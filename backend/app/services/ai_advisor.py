"""M2.3 AI Friend's Darkroom Letter service.

Builds post-development 3x3 color contact sheets (preferring developed contact
prints, falling back to embedded DNG previews or latent thumbnails) and sends
them to Gemini AI Studio as a fellow analog photographer friend writing a warm,
equal, conversational Chinese letter — zero stock-picker cards, zero house
calibration prompt dumps, and zero pretentious jargon.

Supports patient 2-5 minute exponential-backoff retries on the primary strong
model for transient throttling (429/500/502/503/504 and network drops) before
ever falling back to smaller models.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import re
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
from PIL import Image, ImageDraw, ImageFont, ImageOps

from app.config import Settings
from app.models import Frame
from app.schemas import (
    OUTPUT_MEDIA_CATALOG,
    STOCK_CATALOG,
    AiFrameCaptionItem,
    AiFriendLetter,
    AiRollRecommendation,
    resolve_output_medium_for_stock,
)
from app.serializers import parse_exif_datetime
from app.services.dng_validator import extract_color_preview_image

logger = logging.getLogger("app.ai_advisor")

# Patient retry schedule totaling ~175s of waits (~2.9m) plus request latency within a 240s budget.
_PRIMARY_RETRY_BACKOFF_SCHEDULE: tuple[float, ...] = (5.0, 10.0, 20.0, 35.0, 45.0, 60.0)
_SECONDARY_RETRY_BACKOFF_SECONDS = 1.0
_DEFAULT_ASYNC_PATIENCE_SECONDS = 240.0
_RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({429, 500, 502, 503, 504})

_FRAME_TOKEN_RE = re.compile(r"\b(\d{1,2}[A-Z])\b")


class AiAdvisorError(RuntimeError):
    """Raised when all configured AI letter routes fail."""


def _load_tile_font(size: int = 18) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in (
        "/usr/share/fonts/liberation-mono-fonts/LiberationMono-Bold.ttf",
        "/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono-Bold.ttf",
        "/usr/share/fonts/liberation-sans-fonts/LiberationSans-Bold.ttf",
    ):
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except OSError:
                continue
    return ImageFont.load_default()


def _open_frame_image(frame: Frame, data_root: Path) -> Image.Image | None:
    """Prefer developed contact print over raw preview so the friend views actual finished film."""
    for relpath in (frame.contact_relpath, frame.contact_thumb_relpath):
        if relpath:
            candidate = data_root / relpath
            if candidate.exists():
                try:
                    with Image.open(candidate) as src:
                        return ImageOps.exif_transpose(src).convert("RGB")
                except Exception:
                    continue
    if frame.raw_relpath:
        raw_path = data_root / frame.raw_relpath
        if raw_path.exists():
            img = extract_color_preview_image(raw_path)
            if img is not None:
                return img
    if frame.latent_relpath:
        latent_path = data_root / frame.latent_relpath
        if latent_path.exists():
            try:
                with Image.open(latent_path) as src:
                    return ImageOps.exif_transpose(src).convert("RGB")
            except Exception:
                pass
    return None


def build_roll_color_contact_sheets(
    frames: list[Frame],
    data_root: Path,
    *,
    tile_w: int = 420,
    tile_h: int = 280,
    jpeg_quality: int = 82,
) -> list[bytes]:
    """Render up to 4 clear 1260x840 (3x3) post-development color contact sheets."""
    ordered = sorted(frames, key=lambda f: f.frame_index)[:36]
    if not ordered:
        return []

    font = _load_tile_font(13)
    sheets: list[bytes] = []
    cols, rows = 3, 3
    sheet_w, sheet_h = tile_w * cols, tile_h * rows
    pad = 4

    for start in range(0, len(ordered), 9):
        chunk = ordered[start : start + 9]
        canvas = Image.new("RGB", (sheet_w, sheet_h), (18, 17, 15))
        draw = ImageDraw.Draw(canvas)

        for idx, frame in enumerate(chunk):
            col = idx % cols
            row = idx // cols
            cell_x = col * tile_w
            cell_y = row * tile_h

            img = _open_frame_image(frame, data_root)
            if img is not None:
                fitted = ImageOps.contain(
                    img, (tile_w - pad * 2, tile_h - pad * 2), Image.Resampling.LANCZOS
                )
                paste_x = cell_x + (tile_w - fitted.width) // 2
                paste_y = cell_y + (tile_h - fitted.height) // 2
                canvas.paste(fitted, (paste_x, paste_y))
                img.close()
            else:
                draw.rectangle(
                    [cell_x + pad, cell_y + pad, cell_x + tile_w - pad, cell_y + tile_h - pad],
                    fill=(30, 28, 25),
                    outline=(58, 52, 44),
                )

            num = frame.frame_number or f"{frame.frame_index:02d}A"
            dt = parse_exif_datetime(frame.captured_at)
            star = " ★" if frame.selected_for_print else ""
            label = f"{num} · {dt.strftime('%m-%d %H:%M')}{star}" if dt else f"{num}{star}"
            bbox = draw.textbbox((0, 0), label, font=font)
            text_w = bbox[2] - bbox[0]
            text_h = bbox[3] - bbox[1]
            pill_x0, pill_y0 = cell_x + 6, cell_y + 6
            pill_x1 = min(cell_x + tile_w - 6, pill_x0 + text_w + 10)
            pill_y1 = pill_y0 + text_h + 8
            draw.rectangle([pill_x0, pill_y0, pill_x1, pill_y1], fill=(18, 17, 15))
            draw.text((pill_x0 + 5, pill_y0 + 3), label, fill=(224, 192, 138), font=font)

        buf = io.BytesIO()
        canvas.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
        sheets.append(buf.getvalue())

    return sheets


def _format_frame_digest(frames: list[Frame]) -> str:
    ordered = sorted(frames, key=lambda f: f.frame_index)[:36]
    lines: list[str] = []
    for f in ordered:
        num = f.frame_number or f"{f.frame_index:02d}A"
        dt = parse_exif_datetime(f.captured_at)
        time_str = dt.strftime("%Y-%m-%d %H:%M") if dt else "未知时间"
        status = "已打星挑出" if f.selected_for_print else "接触印相"
        meta_bits = [b for b in (f.lens_model or f.lens_code_6bit, f.aperture, f.shutter_speed) if b]
        if f.iso:
            meta_bits.append(f"ISO {f.iso}")
        meta_str = " · ".join(meta_bits) if meta_bits else "未记录参数"
        lines.append(f"- {num} | {time_str} | {status} | {meta_str}")
    return "\n".join(lines)


def _format_recipe_context(
    stock_id: str | None,
    output_medium: str | None,
    exposure_rating: str,
    process_mode: str,
) -> tuple[str, str]:
    sid = stock_id if stock_id and stock_id in STOCK_CATALOG else "kodak_portra_400"
    stock_meta = STOCK_CATALOG[sid]
    eff_medium = resolve_output_medium_for_stock(sid, output_medium)
    medium_meta = OUTPUT_MEDIA_CATALOG[eff_medium]
    rating_label = {"box": "按原速 BOX", "over_2_3": "过曝 +2/3 档", "over_1": "过曝 +1 档"}.get(
        exposure_rating, "按原速 BOX"
    )
    proc_label = {"normal": "常冲", "push_1": "迫冲 +1", "push_2": "迫冲 +2"}.get(
        process_mode, "常冲"
    )
    return stock_meta.display_name, f"{medium_meta.display_name}（{rating_label} · {proc_label}）"


def _build_friend_letter_prompts(
    roll_title: str,
    frames: list[Frame],
    sheet_count: int,
    *,
    stock_id: str | None = None,
    output_medium: str | None = None,
    exposure_rating: str = "box",
    process_mode: str = "normal",
) -> tuple[str, str]:
    stock_name, medium_desc = _format_recipe_context(
        stock_id, output_medium, exposure_rating, process_mode
    )
    system_prompt = (
        "你是一位远在国内、同样喜欢拍胶片的多年老友。刚刚在台灯下拆开朋友寄来的"
        "一卷冲好的 35mm 成片接触印相，趁着热乎劲给他回一封轻松、真诚、平视的中文长信。\n\n"
        "写作分寸（务必遵守）：\n"
        "1. 像熟悉的老朋友聊看片子的感受，语气自然松弛、有温度、有画面感。\n"
        "2. 严禁出现任何居高临下、客服式或装腔作势的头衔与称呼。\n"
        "3. 不要写四段式八股文小标题，不要做器材参数复读或教学说教，不要推荐其他胶卷型号。\n"
        "4. 用 2 到 4 个自然段（合计约 320–560 字）聊这卷照片的时间线、光线气质、颜色和情绪，"
        "自然地提到 2–4 张最打动你的具体帧号（请原样使用图上标出的帧号，例如 01A、08A、17A，方便点击跳过去看）。\n"
        "5. 同次顺手给出一行克制、有画面感的备选卷名建议（4–16 字，不强求用户改名）。\n"
        "6. 同次为有画面的每一帧写一句 10–15 字左右的中文氛围短注（只写光影、情绪和画面感，不写器材参数和胶卷名）。\n\n"
        "=== 仅输出合法 JSON ===\n"
        "{\n"
        '  "letter": {\n'
        '    "greeting": "简短开场称呼，如：晚上好，刚把你这卷摊在灯箱上看完：",\n'
        '    "paragraphs": ["第一段正文……", "第二段正文……", "第三段正文……"],\n'
        '    "closing": "简短温暖的落款收尾，如：下卷拍完记得再寄过来。—— 老友"\n'
        "  },\n"
        '  "suggested_title": "4-16字克制有画面感的备选卷名",\n'
        '  "frame_captions": [\n'
        '    {"frame_number": "01A", "caption_zh": "10-15字中文氛围短注"}\n'
        "  ]\n"
        "}"
    )
    user_prompt = (
        f"随信附上 {sheet_count} 张按顺序拼好的 3x3 冲片成片接触印相（共 {len(frames)} 帧；"
        "每格左上角标有帧号与拍摄时间，标有 ★ 的是朋友挑出来准备放大精冲的片子）。\n\n"
        f"当前卷名：{roll_title}\n"
        f"已冲胶卷：{stock_name}\n"
        f"输出介质与冲洗：{medium_desc}\n\n"
        "=== 每帧拍摄摘要（仅供顺手参照时间线，切勿机械复读参数） ===\n"
        f"{_format_frame_digest(frames)}\n"
    )
    return system_prompt, user_prompt


def _gemini_thinking_config(model: str, thinking_level: str) -> dict[str, Any] | None:
    lvl = (thinking_level or "medium").strip().lower()
    m = model.strip().lower()
    if m.startswith("gemini-2.5") or m.startswith("gemini-2.0"):
        budget_map = {"off": 0, "minimal": 512, "low": 1024, "medium": 4096, "high": 8192}
        if lvl == "off":
            return {"thinkingBudget": 0}
        return {"thinkingBudget": budget_map.get(lvl, 4096), "includeThoughts": False}
    if lvl == "off":
        return None
    if lvl not in {"minimal", "low", "medium", "high"}:
        lvl = "medium"
    return {"thinkingLevel": lvl, "includeThoughts": False}


def _build_gemini_payload(
    sheets: list[bytes],
    system_prompt: str,
    user_prompt: str,
    model: str,
    thinking_level: str,
) -> dict[str, Any]:
    parts: list[dict[str, Any]] = [
        {
            "inlineData": {
                "mimeType": "image/jpeg",
                "data": base64.b64encode(sheet).decode("ascii"),
            }
        }
        for sheet in sheets
    ]
    parts.append({"text": user_prompt})

    gen_config: dict[str, Any] = {
        "temperature": 0.8,
        "responseMimeType": "application/json",
    }
    thinking_cfg = _gemini_thinking_config(model, thinking_level)
    if thinking_cfg is not None:
        gen_config["thinkingConfig"] = thinking_cfg

    return {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": gen_config,
    }


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    parsed = json.loads(text, strict=False)
    if not isinstance(parsed, dict):
        raise ValueError("AI output JSON must be an object.")
    return parsed


def _sanitize_tone(text: str) -> str:
    """Hard guardrail: strip forbidden pretentious address if a model ever slips up."""
    if "\u4e3b\u7406\u4eba" in text:
        logger.warning("Stripped forbidden term from AI letter output.")
        return text.replace("\u4e3b\u7406\u4eba", "老友")
    return text


def _normalize_frame_num(raw: str) -> str:
    s = raw.strip().upper().lstrip("#")
    m = re.match(r"^(\d{1,2})([A-Z]?)$", s)
    if not m:
        return s
    num = int(m.group(1))
    suffix = m.group(2)
    return f"{num:02d}{suffix}"


def _normalize_friend_letter(
    raw_obj: dict[str, Any],
    *,
    frames: list[Frame],
    provider_used: str,
    model_used: str,
    fallback_used: bool,
    sheet_count: int,
    stock_used: str | None,
    output_medium_used: str | None,
) -> AiRollRecommendation:
    raw_letter = raw_obj.get("letter")
    if not isinstance(raw_letter, dict):
        raise ValueError("AI response missing 'letter' object.")

    greeting = _sanitize_tone(str(raw_letter.get("greeting", "")).strip()) or "刚把这卷看完："
    raw_paragraphs = raw_letter.get("paragraphs")
    paragraphs: list[str] = []
    if isinstance(raw_paragraphs, list):
        for p in raw_paragraphs:
            cleaned = _sanitize_tone(str(p).strip())
            if cleaned:
                paragraphs.append(cleaned)
    elif isinstance(raw_paragraphs, str) and raw_paragraphs.strip():
        paragraphs = [
            _sanitize_tone(chunk.strip())
            for chunk in raw_paragraphs.split("\n")
            if chunk.strip()
        ]
    if not paragraphs:
        raise ValueError("AI letter has empty paragraphs.")

    closing = _sanitize_tone(str(raw_letter.get("closing", "")).strip()) or "下卷再聊。—— 老友"

    valid_frame_nums: dict[str, str] = {}
    for f in frames:
        canonical = (f.frame_number or f"{f.frame_index:02d}A").strip().upper()
        valid_frame_nums[_normalize_frame_num(canonical)] = canonical
        valid_frame_nums[canonical] = canonical

    mentioned: list[str] = []
    joined_text = "\n".join(paragraphs)
    for match in _FRAME_TOKEN_RE.findall(joined_text.upper()):
        norm_tok = _normalize_frame_num(match)
        canonical = valid_frame_nums.get(norm_tok) or valid_frame_nums.get(match)
        if canonical and canonical not in mentioned:
            mentioned.append(canonical)

    raw_title = _sanitize_tone(str(raw_obj.get("suggested_title") or "").strip())
    raw_title = raw_title.strip("《》\"'“”").strip()
    suggested_title = raw_title[:48] if raw_title else None

    raw_captions = raw_obj.get("frame_captions") or []
    captions: list[AiFrameCaptionItem] = []
    seen_caption_frames: set[str] = set()
    if isinstance(raw_captions, list):
        for entry in raw_captions:
            if not isinstance(entry, dict):
                continue
            fnum_raw = str(entry.get("frame_number", "")).strip().upper()
            cap_raw = _sanitize_tone(str(entry.get("caption_zh", "")).strip())
            if not fnum_raw or not cap_raw:
                continue
            canonical = valid_frame_nums.get(_normalize_frame_num(fnum_raw)) or valid_frame_nums.get(
                fnum_raw
            )
            if not canonical or canonical in seen_caption_frames:
                continue
            seen_caption_frames.add(canonical)
            captions.append(AiFrameCaptionItem(frame_number=canonical, caption_zh=cap_raw[:40]))

    return AiRollRecommendation(
        generated_at=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        provider_used=provider_used,
        model_used=model_used,
        fallback_used=fallback_used,
        sheet_count=sheet_count,
        frame_count=len(frames),
        recommendations=[],
        letter=AiFriendLetter(
            greeting=greeting,
            paragraphs=paragraphs,
            closing=closing,
            mentioned_frames=mentioned,
        ),
        suggested_title=suggested_title,
        frame_captions=captions,
        stock_used=stock_used,
        output_medium_used=output_medium_used,
    )


async def list_gemini_models(settings: Settings) -> list[dict[str, Any]]:
    """Query Google AI Studio /models endpoint for available generateContent models."""
    if not settings.gemini_api_key:
        raise AiAdvisorError("GEMINI_API_KEY is not configured.")
    url = f"{settings.gemini_api_base}/models?pageSize=100"
    client_kwargs: dict[str, Any] = {"timeout": settings.ai_advisor_timeout_seconds}
    if settings.gemini_http_proxy:
        client_kwargs["proxy"] = settings.gemini_http_proxy

    async with httpx.AsyncClient(**client_kwargs) as client:
        resp = await client.get(url, headers={"x-goog-api-key": settings.gemini_api_key})
        resp.raise_for_status()
        payload = resp.json()

    models: list[dict[str, Any]] = []
    for raw in payload.get("models", []):
        methods = raw.get("supportedGenerationMethods") or []
        if "generateContent" not in methods:
            continue
        name = str(raw.get("name", ""))
        short_id = name.removeprefix("models/")
        models.append(
            {
                "id": short_id,
                "display_name": str(raw.get("displayName", short_id)),
                "description": str(raw.get("description", "")),
                "input_token_limit": raw.get("inputTokenLimit"),
                "output_token_limit": raw.get("outputTokenLimit"),
            }
        )
    return models


async def _call_gemini(
    settings: Settings,
    model: str,
    thinking_level: str,
    sheets: list[bytes],
    system_prompt: str,
    user_prompt: str,
) -> tuple[dict[str, Any], dict[str, Any]]:
    url = f"{settings.gemini_api_base}/models/{model}:generateContent"
    body = _build_gemini_payload(sheets, system_prompt, user_prompt, model, thinking_level)
    timeout = httpx.Timeout(
        connect=15.0,
        write=30.0,
        read=float(settings.ai_advisor_timeout_seconds),
        pool=15.0,
    )
    client_kwargs: dict[str, Any] = {
        "timeout": timeout,
        "limits": httpx.Limits(max_keepalive_connections=0),
    }
    if settings.gemini_http_proxy:
        client_kwargs["proxy"] = settings.gemini_http_proxy

    async with httpx.AsyncClient(**client_kwargs) as client:
        resp = await client.post(
            url,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": settings.gemini_api_key,
            },
            json=body,
        )
        resp.raise_for_status()
        data = resp.json()

    candidates = data.get("candidates") or []
    if not candidates:
        raise ValueError(f"Gemini returned no candidates: {data}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    text_chunks = [
        str(p.get("text", ""))
        for p in parts
        if isinstance(p, dict) and p.get("text") and not p.get("thought")
    ]
    if not text_chunks:
        raise ValueError("Gemini candidate had no non-thought text content.")
    raw_text = "\n".join(text_chunks)
    parsed = _extract_json_object(raw_text)
    usage = data.get("usageMetadata") or {}
    return parsed, {"usage_metadata": usage, "raw_response_text": raw_text}


def _is_retryable_gemini_error(exc: Exception) -> bool:
    """Retry transient network issues, timeouts, and 429/5xx throttling on the primary model."""
    if isinstance(
        exc,
        (
            httpx.RemoteProtocolError,
            httpx.ConnectError,
            httpx.ConnectTimeout,
            httpx.ReadTimeout,
            httpx.PoolTimeout,
        ),
    ):
        return True
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code in _RETRYABLE_STATUS_CODES
    return False


def _format_attempt_error(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        snippet = ""
        try:
            payload = exc.response.json()
            err_msg = (payload.get("error") or {}).get("message")
            if err_msg:
                snippet = str(err_msg)
        except Exception:
            snippet = exc.response.text
        snippet = " ".join(snippet.split())[:200]
        return f"HTTP {exc.response.status_code}: {snippet}" if snippet else f"HTTP {exc.response.status_code}"
    return f"{type(exc).__name__}: {exc}"


def _mock_letter(
    frames: list[Frame],
    sheet_count: int,
    *,
    stock_used: str | None = None,
    output_medium_used: str | None = None,
) -> AiRollRecommendation:
    ordered = sorted(frames, key=lambda f: f.frame_index)
    nums = [f.frame_number or f"{f.frame_index:02d}A" for f in ordered]
    ref_a = nums[0] if nums else "01A"
    ref_b = nums[min(1, len(nums) - 1)] if nums else "02A"
    ref_c = nums[min(2, len(nums) - 1)] if nums else ref_b
    stock_label = (
        STOCK_CATALOG[stock_used].display_name
        if stock_used and stock_used in STOCK_CATALOG
        else "这卷胶片"
    )
    captions = [
        AiFrameCaptionItem(frame_number=num, caption_zh="光线落下来，街头一时安静了")
        for num in nums[:36]
    ]
    mentioned = list(dict.fromkeys([ref_a, ref_b, ref_c]))
    return AiRollRecommendation(
        generated_at=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        provider_used="mock",
        model_used="darkroom-letter-mock-v1",
        fallback_used=False,
        sheet_count=sheet_count,
        frame_count=len(frames),
        recommendations=[],
        letter=AiFriendLetter(
            greeting="晚上好，刚把你寄来的这卷成片摊在台灯下看完：",
            paragraphs=[
                f"整卷用 {stock_label} 冲出来的色调比我想的还沉静一些。从 {ref_a} 那一格开始，"
                "光线还带着午后刚斜下来的温度，街角亮处没有刺眼，阴影也留着让人愿意多停两秒的空气感。",
                f"往后翻到 {ref_b} 的时候我多看了一会儿，构图松松地留了白，看着特别舒服；"
                f"到了 {ref_c} 情绪一下收紧了，前后两格放在一起像一段刚刚好的呼吸节奏。",
                "这一卷整体没有用力过猛的地方，反而是这种不急不躁的日常感最耐看。挑好准备放大的那几格，"
                "记得也顺便留一张给我瞧瞧。",
            ],
            closing="下卷拍完再寄过来一起看。—— 老友",
            mentioned_frames=mentioned,
        ),
        suggested_title="午后微光与慢步行纪",
        frame_captions=captions,
        stock_used=stock_used,
        output_medium_used=output_medium_used,
    )


async def recommend_roll_stocks(
    settings: Settings,
    roll_title: str,
    frames: list[Frame],
    sheets: list[bytes],
    *,
    provider_override: str | None = None,
    model_override: str | None = None,
    thinking_level_override: str | None = None,
    scene_telemetry: dict[str, Any] | None = None,
    auto_exposure: bool = False,
    stock_id: str | None = None,
    output_medium: str | None = None,
    exposure_rating: str = "box",
    process_mode: str = "normal",
    patience_budget_seconds: float = _DEFAULT_ASYNC_PATIENCE_SECONDS,
    on_retry: Callable[[int, str, float], None] | None = None,
) -> tuple[AiRollRecommendation, dict[str, Any]]:
    """Compose a Friend's Darkroom Letter with patient exponential-backoff retries on the primary model."""
    _ = scene_telemetry, auto_exposure
    if not frames or not sheets:
        raise AiAdvisorError("Roll contains no frames or contact sheets to analyze.")

    eff_stock = stock_id if stock_id and stock_id in STOCK_CATALOG else "kodak_portra_400"
    eff_medium = resolve_output_medium_for_stock(eff_stock, output_medium)

    if (provider_override == "mock") or (
        provider_override is None and settings.ai_advisor_primary == "mock" and not model_override
    ):
        t0 = time.monotonic()
        letter_res = _mock_letter(
            frames,
            len(sheets),
            stock_used=eff_stock,
            output_medium_used=eff_medium,
        )
        return letter_res, {"elapsed_seconds": round(time.monotonic() - t0, 3), "attempts": []}

    system_prompt, user_prompt = _build_friend_letter_prompts(
        roll_title,
        frames,
        len(sheets),
        stock_id=eff_stock,
        output_medium=eff_medium,
        exposure_rating=exposure_rating,
        process_mode=process_mode,
    )
    thinking_level = thinking_level_override or settings.gemini_thinking_level

    routes: list[str] = []
    if provider_override == "gemini":
        if not settings.gemini_api_key:
            raise AiAdvisorError("GEMINI_API_KEY is not configured.")
        routes.append(model_override or settings.gemini_models[0])
    elif model_override:
        if not settings.gemini_api_key:
            raise AiAdvisorError("GEMINI_API_KEY is not configured.")
        routes.append(model_override)
    else:
        if settings.gemini_api_key:
            routes.extend(settings.gemini_models)

    if not routes:
        raise AiAdvisorError("GEMINI_API_KEY is not configured.")

    payload_kb = round(sum(len(s) for s in sheets) / 1024.0, 1)
    logger.info(
        "AI letter request start: roll=%r frames=%d sheets=%d payload_kb=%.1f "
        "thinking_level=%s patience_s=%.0f proxy=%s routes=%s",
        roll_title,
        len(frames),
        len(sheets),
        payload_kb,
        thinking_level,
        patience_budget_seconds,
        bool(settings.gemini_http_proxy),
        routes,
    )

    attempts: list[dict[str, Any]] = []
    t_start = time.monotonic()

    for model_idx, model in enumerate(routes):
        is_primary = model_idx == 0
        max_tries = len(_PRIMARY_RETRY_BACKOFF_SCHEDULE) + 1 if is_primary else 2
        for try_idx in range(max_tries):
            t_call = time.monotonic()
            try:
                raw_obj, meta = await _call_gemini(
                    settings, model, thinking_level, sheets, system_prompt, user_prompt
                )
                result = _normalize_friend_letter(
                    raw_obj,
                    frames=frames,
                    provider_used="gemini",
                    model_used=model,
                    fallback_used=model_idx > 0,
                    sheet_count=len(sheets),
                    stock_used=eff_stock,
                    output_medium_used=eff_medium,
                )
                elapsed_s = round(time.monotonic() - t_call, 3)
                attempts.append(
                    {
                        "provider": "gemini",
                        "model": model,
                        "try": try_idx + 1,
                        "ok": True,
                        "elapsed_s": elapsed_s,
                    }
                )
                logger.info(
                    "AI letter succeeded: roll=%r model=%s fallback=%s try=%d "
                    "elapsed_s=%.2f total_s=%.2f mentioned=%s captions=%d",
                    roll_title,
                    model,
                    model_idx > 0,
                    try_idx + 1,
                    elapsed_s,
                    round(time.monotonic() - t_start, 2),
                    result.letter.mentioned_frames if result.letter else [],
                    len(result.frame_captions),
                )
                return result, {
                    "elapsed_seconds": round(time.monotonic() - t_start, 3),
                    "attempts": attempts,
                    "system_prompt": system_prompt,
                    "user_prompt": user_prompt,
                    **meta,
                }
            except Exception as exc:
                elapsed_s = round(time.monotonic() - t_call, 3)
                total_elapsed_s = time.monotonic() - t_start
                err_msg = _format_attempt_error(exc)
                retryable = _is_retryable_gemini_error(exc)
                has_more_tries = try_idx + 1 < max_tries
                within_budget = (
                    (total_elapsed_s < patience_budget_seconds) if is_primary else (elapsed_s < 15.0)
                )
                will_retry = retryable and has_more_tries and within_budget
                backoff_s = (
                    min(
                        _PRIMARY_RETRY_BACKOFF_SCHEDULE[try_idx],
                        max(0.0, patience_budget_seconds - total_elapsed_s),
                    )
                    if (is_primary and will_retry)
                    else (_SECONDARY_RETRY_BACKOFF_SECONDS if will_retry else 0.0)
                )
                attempts.append(
                    {
                        "provider": "gemini",
                        "model": model,
                        "try": try_idx + 1,
                        "ok": False,
                        "error": err_msg,
                        "elapsed_s": elapsed_s,
                        "retry_wait_s": round(backoff_s, 1) if will_retry else 0.0,
                    }
                )
                logger.warning(
                    "AI letter attempt failed: roll=%r model=%s try=%d elapsed_s=%.2f "
                    "will_retry=%s wait_s=%.1f error=%s",
                    roll_title,
                    model,
                    try_idx + 1,
                    elapsed_s,
                    will_retry,
                    backoff_s,
                    err_msg,
                )
                if will_retry:
                    if on_retry is not None:
                        on_retry(try_idx + 1, model, backoff_s)
                    if backoff_s > 0:
                        await asyncio.sleep(backoff_s)
                    continue
                break

    summary = "; ".join(
        f"{a['provider']}/{a['model']}#{a.get('try', 1)}: {a.get('error')}" for a in attempts
    )
    raise AiAdvisorError(f"All AI letter routes failed ({summary})")


compose_friend_letter = recommend_roll_stocks
