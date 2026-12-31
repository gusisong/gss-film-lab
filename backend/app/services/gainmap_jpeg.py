"""Pure-Python / Pillow ISO 21496-1 & Ultra HDR Gain Map JPEG slicer and compositor.

Preserves dual-frame MPF, XMP GContainer/hdrgm, and ISO 21496-1 APP2 segments
while padding border / sprocket regions with the exact zero-gain neutral byte
so frame borders and perforations stay strictly clamped at SDR <= 1.0.
Zero NumPy dependency.
"""

from __future__ import annotations

import io
import math
import re
import struct
from dataclasses import dataclass

from PIL import Image

_XMP_PREFIX = b"http://ns.adobe.com/xap/1.0/\x00"
_MPF_PREFIX = b"MPF\x00"
_ISO_21496_PREFIX = b"urn:iso:std:iso:ts:21496\x00"

_SOI = b"\xff\xd8"
_EOI = b"\xff\xd9"


@dataclass(frozen=True)
class GainMapBundle:
    """Extracted metadata and secondary grayscale Gain Map payload from an HDR JPEG."""

    primary_xmp_segments: tuple[bytes, ...]
    primary_iso_segments: tuple[bytes, ...]
    secondary_xmp_segments: tuple[bytes, ...]
    secondary_iso_segments: tuple[bytes, ...]
    gainmap_jpeg: bytes
    neutral_byte: int
    gain_map_min: float = 0.0
    gain_map_max: float = 0.0
    gamma: float = 1.0


def _iter_jpeg_segments(data: bytes) -> list[tuple[int, int, int, bytes]]:
    """Return `(marker, start, end, payload)` for header segments before SOS/EOI."""
    if len(data) < 4 or data[:2] != _SOI:
        return []
    pos = 2
    n = len(data)
    segments: list[tuple[int, int, int, bytes]] = []
    while pos + 1 < n:
        if data[pos] != 0xFF:
            break
        while pos < n and data[pos] == 0xFF:
            pos += 1
        if pos >= n:
            break
        marker = data[pos]
        pos += 1
        if marker in (0xD9, 0xDA):  # EOI or SOS (start of entropy scan)
            break
        if marker == 0x00 or marker == 0x01 or 0xD0 <= marker <= 0xD7:
            continue
        if pos + 2 > n:
            break
        seg_len = struct.unpack(">H", data[pos : pos + 2])[0]
        if seg_len < 2 or pos + seg_len > n:
            break
        seg_start = pos - 2
        seg_end = pos + seg_len
        payload = data[pos + 2 : seg_end]
        segments.append((marker, seg_start, seg_end, payload))
        pos = seg_end
    return segments


def _parse_mpf_secondary_range(mpf_payload: bytes, mpf_tiff_offset: int, total_len: int) -> tuple[int, int] | None:
    """Parse CIPA DC-007 MPF APP2 payload and return `(start, end)` of image #1."""
    if not mpf_payload.startswith(_MPF_PREFIX) or len(mpf_payload) < 12:
        return None
    tiff = mpf_payload[4:]
    endian_tag = tiff[:2]
    if endian_tag == b"MM":
        endian = ">"
    elif endian_tag == b"II":
        endian = "<"
    else:
        return None
    magic = struct.unpack(f"{endian}H", tiff[2:4])[0]
    if magic != 42:
        return None
    ifd_offset = struct.unpack(f"{endian}I", tiff[4:8])[0]
    if ifd_offset + 2 > len(tiff):
        return None
    entry_count = struct.unpack(f"{endian}H", tiff[ifd_offset : ifd_offset + 2])[0]
    mp_entry_offset: int | None = None
    num_images = 0
    for idx in range(entry_count):
        base = ifd_offset + 2 + idx * 12
        if base + 12 > len(tiff):
            break
        tag, _typ, count, val_off = struct.unpack(f"{endian}HHII", tiff[base : base + 12])
        if tag == 0xB001:  # NumberOfImages
            num_images = val_off if endian == "<" else (
                struct.unpack(">H", tiff[base + 8 : base + 10])[0] if _typ == 3 else val_off
            )
        elif tag == 0xB002 and count >= 32:  # MPEntry
            mp_entry_offset = val_off

    if num_images < 2 or mp_entry_offset is None:
        return None
    second_entry = mp_entry_offset + 16
    if second_entry + 16 > len(tiff):
        return None
    _attr, img_size, img_offset, _dep1, _dep2 = struct.unpack(
        f"{endian}IIIHH", tiff[second_entry : second_entry + 16]
    )
    if img_size <= 0 or img_offset == 0:
        return None
    abs_start = mpf_tiff_offset + img_offset
    abs_end = abs_start + img_size
    if 0 < abs_start < abs_end <= total_len:
        return abs_start, abs_end
    return None


def _parse_xmp_float(xml_text: str, name: str) -> float | None:
    attr_match = re.search(rf'hdrgm:{re.escape(name)}="([^"]+)"', xml_text)
    if attr_match:
        try:
            return float(attr_match.group(1).strip().split()[0])
        except ValueError:
            pass
    elem_match = re.search(
        rf"<hdrgm:{re.escape(name)}[^>]*>\s*([^<]+?)\s*</hdrgm:{re.escape(name)}>",
        xml_text,
    )
    if elem_match:
        raw = elem_match.group(1).strip()
        li_match = re.search(r"<rdf:li[^>]*>\s*([^<]+?)\s*</rdf:li>", raw)
        candidate = li_match.group(1).strip() if li_match else raw.split()[0]
        try:
            return float(candidate)
        except ValueError:
            pass
    return None


def _parse_iso_21496_params(payload: bytes) -> tuple[float, float, float] | None:
    """Parse `(gain_map_min, gain_map_max, gamma)` from an ISO 21496-1 APP2 payload."""
    if not payload.startswith(_ISO_21496_PREFIX):
        return None
    body = payload[len(_ISO_21496_PREFIX) :]
    # min_version(H), writer_version(H), flags(B)
    if len(body) < 5 + 16 + 24:
        return None
    _min_ver, _writer_ver, flags = struct.unpack(">HHB", body[:5])
    # Single-channel or first channel: skip base/alt headroom (4 * uint32 = 16 bytes)
    off = 5 + 16
    if off + 24 > len(body):
        return None
    # Each channel: min(i32/u32), max(i32/u32), gamma(u32/u32), base_offset(i32/u32), alt_offset(i32/u32)
    min_num, min_den, max_num, max_den, gam_num, gam_den = struct.unpack(
        ">iIiIII", body[off : off + 24]
    )
    if min_den == 0 or max_den == 0 or gam_den == 0:
        return None
    _ = flags
    return (min_num / min_den, max_num / max_den, gam_num / gam_den)


def _compute_neutral_byte(gain_map_min: float, gain_map_max: float, gamma: float) -> int:
    """Compute the 8-bit Gain Map pixel value representing linear gain 1.0 (0 EV)."""
    if gain_map_max <= gain_map_min or gamma <= 0.0:
        return 0
    if gain_map_min >= 0.0:
        return 0
    if gain_map_max <= 0.0:
        return 255
    ratio = (-gain_map_min) / (gain_map_max - gain_map_min)
    val = round(math.pow(max(0.0, min(1.0, ratio)), 1.0 / gamma) * 255.0)
    return max(0, min(255, int(val)))


def _find_second_soi_after_primary(data: bytes) -> int | None:
    """Fallback scanner to locate secondary JPEG SOI after primary JPEG EOI."""
    eoi = data.find(_EOI)
    if eoi == -1:
        return None
    soi = data.find(_SOI, eoi + 2)
    return soi if soi != -1 else None


def _is_hdr_xmp(payload: bytes) -> bool:
    if not payload.startswith(_XMP_PREFIX):
        return False
    low = payload.lower()
    return b"hdrgm" in low or b"gcontainer" in low or b"gainmap" in low


def _wrap_segment(marker: int, payload: bytes) -> bytes:
    return bytes((0xFF, marker)) + struct.pack(">H", len(payload) + 2) + payload


def _inject_segments_after_soi(jpeg_bytes: bytes, segments: list[bytes]) -> bytes:
    """Insert raw JPEG marker segments immediately after SOI (bytes 0..2)."""
    if not segments:
        return jpeg_bytes
    if len(jpeg_bytes) < 2 or jpeg_bytes[:2] != _SOI:
        return jpeg_bytes
    return _SOI + b"".join(segments) + jpeg_bytes[2:]


def _strip_existing_hdr_and_mpf_segments(jpeg_bytes: bytes) -> bytes:
    """Remove any preexisting XMP HDR, ISO 21496-1, or MPF segments from a freshly encoded JPEG."""
    segs = _iter_jpeg_segments(jpeg_bytes)
    if not segs:
        return jpeg_bytes
    remove_ranges: list[tuple[int, int]] = []
    for marker, start, end, payload in segs:
        if marker == 0xE1 and _is_hdr_xmp(payload):
            remove_ranges.append((start, end))
        elif marker == 0xE2 and (
            payload.startswith(_MPF_PREFIX) or payload.startswith(_ISO_21496_PREFIX)
        ):
            remove_ranges.append((start, end))
    if not remove_ranges:
        return jpeg_bytes
    chunks: list[bytes] = []
    cursor = 0
    for start, end in remove_ranges:
        chunks.append(jpeg_bytes[cursor:start])
        cursor = end
    chunks.append(jpeg_bytes[cursor:])
    return b"".join(chunks)


def _update_gcontainer_gainmap_length(xmp_payload: bytes, gainmap_len: int) -> bytes:
    """Update Item:Length of the GainMap entry in primary GContainer XMP."""
    if not xmp_payload.startswith(_XMP_PREFIX):
        return xmp_payload
    xml_text = xmp_payload[len(_XMP_PREFIX) :].decode("utf-8", errors="replace")

    def _patch_semantic_block(block: str) -> str:
        if "GainMap" not in block:
            return block
        patched = re.sub(
            r'(Item:Length=")\d+(")',
            rf"\g<1>{gainmap_len}\g<2>",
            block,
        )
        if patched != block:
            return patched
        return re.sub(
            r"(<Item:Length[^>]*>)\s*\d+\s*(</Item:Length>)",
            rf"\g<1>{gainmap_len}\g<2>",
            block,
        )

    # Patch inside each rdf:li element so the Primary item's Length is untouched.
    updated_xml = re.sub(
        r"<rdf:li\b.*?(?:/>|</rdf:li>)",
        lambda m: _patch_semantic_block(m.group(0)),
        xml_text,
        flags=re.DOTALL,
    )
    return _XMP_PREFIX + updated_xml.encode("utf-8")


def build_mpf_app2_segment(
    primary_size: int,
    gainmap_size: int,
    gainmap_offset_from_tiff: int,
) -> bytes:
    """Build a standard big-endian CIPA DC-007 2-image MPF APP2 segment."""
    tiff_header = b"MM\x00*\x00\x00\x00\x08"
    # IFD0: 2 bytes count + 3*12 bytes entries + 4 bytes nextIFD = 42 bytes -> offset 8 + 42 = 50
    mp_entry_offset = 50
    ifd0 = struct.pack(">H", 3)
    # 0xB000 MPFVersion (UNDEFINED, count 4, value "0100")
    ifd0 += struct.pack(">HHII", 0xB000, 7, 4, 0)[:-4] + b"0100"
    # 0xB001 NumberOfImages (LONG, count 1, value 2)
    ifd0 += struct.pack(">HHII", 0xB001, 4, 1, 2)
    # 0xB002 MPEntry (UNDEFINED, count 32, offset 50)
    ifd0 += struct.pack(">HHII", 0xB002, 7, 32, mp_entry_offset)
    ifd0 += struct.pack(">I", 0)  # Next IFD = 0

    # Entry 0: Primary baseline JPEG (attr 0x00030000 = representative JPEG primary)
    entry0 = struct.pack(">IIIHH", 0x00030000, primary_size, 0, 0, 0)
    # Entry 1: Dependent Gain Map image (attr 0x00000000 = undefined auxiliary)
    entry1 = struct.pack(">IIIHH", 0x00000000, gainmap_size, gainmap_offset_from_tiff, 0, 0)

    payload = _MPF_PREFIX + tiff_header + ifd0 + entry0 + entry1
    return _wrap_segment(0xE2, payload)


def extract_gainmap_bundle(data: bytes) -> GainMapBundle | None:
    """Inspect JPEG bytes and extract Gain Map metadata + secondary payload if present."""
    primary_segs = _iter_jpeg_segments(data)
    if not primary_segs:
        return None

    mpf_range: tuple[int, int] | None = None
    primary_xmp: list[bytes] = []
    primary_iso: list[bytes] = []
    has_mpf = False
    has_hdr_marker = False

    for marker, start, _end, payload in primary_segs:
        if marker == 0xE2 and payload.startswith(_MPF_PREFIX):
            has_mpf = True
            tiff_off = start + 2 + 2 + len(_MPF_PREFIX)
            parsed = _parse_mpf_secondary_range(payload, tiff_off, len(data))
            if parsed is not None:
                mpf_range = parsed
        elif marker == 0xE2 and payload.startswith(_ISO_21496_PREFIX):
            has_hdr_marker = True
            primary_iso.append(_wrap_segment(marker, payload))
        elif marker == 0xE1 and _is_hdr_xmp(payload):
            has_hdr_marker = True
            primary_xmp.append(_wrap_segment(marker, payload))

    if not (has_mpf and has_hdr_marker):
        return None

    if mpf_range is not None:
        sec_start, sec_end = mpf_range
        gainmap_jpeg = data[sec_start:sec_end]
    else:
        sec_start = _find_second_soi_after_primary(data)
        if sec_start is None:
            return None
        gainmap_jpeg = data[sec_start:]

    if len(gainmap_jpeg) < 4 or gainmap_jpeg[:2] != _SOI:
        return None

    sec_segs = _iter_jpeg_segments(gainmap_jpeg)
    sec_xmp: list[bytes] = []
    sec_iso: list[bytes] = []
    gain_min: float | None = None
    gain_max: float | None = None
    gamma: float | None = None

    for marker, _start, _end, payload in sec_segs:
        if marker == 0xE2 and payload.startswith(_ISO_21496_PREFIX):
            sec_iso.append(_wrap_segment(marker, payload))
            iso_params = _parse_iso_21496_params(payload)
            if iso_params is not None:
                gain_min, gain_max, gamma = iso_params
        elif marker == 0xE1 and _is_hdr_xmp(payload):
            sec_xmp.append(_wrap_segment(marker, payload))
            if gain_min is None and payload.startswith(_XMP_PREFIX):
                xml_text = payload[len(_XMP_PREFIX) :].decode("utf-8", errors="replace")
                parsed_min = _parse_xmp_float(xml_text, "GainMapMin")
                parsed_max = _parse_xmp_float(xml_text, "GainMapMax")
                parsed_gam = _parse_xmp_float(xml_text, "Gamma")
                if parsed_max is not None:
                    gain_min = parsed_min if parsed_min is not None else 0.0
                    gain_max = parsed_max
                    gamma = parsed_gam if parsed_gam is not None and parsed_gam > 0 else 1.0

    # Also allow XMP-only fallback from primary if secondary lacked values
    if gain_min is None:
        for seg in primary_xmp:
            raw_payload = seg[4:]
            if raw_payload.startswith(_XMP_PREFIX):
                xml_text = raw_payload[len(_XMP_PREFIX) :].decode("utf-8", errors="replace")
                parsed_min = _parse_xmp_float(xml_text, "GainMapMin")
                parsed_max = _parse_xmp_float(xml_text, "GainMapMax")
                parsed_gam = _parse_xmp_float(xml_text, "Gamma")
                if parsed_max is not None:
                    gain_min = parsed_min if parsed_min is not None else 0.0
                    gain_max = parsed_max
                    gamma = parsed_gam if parsed_gam is not None and parsed_gam > 0 else 1.0
                    break

    g_min = gain_min if gain_min is not None else 0.0
    g_max = gain_max if gain_max is not None else 0.0
    g_gam = gamma if gamma is not None and gamma > 0 else 1.0
    neutral_byte = _compute_neutral_byte(g_min, g_max, g_gam)

    return GainMapBundle(
        primary_xmp_segments=tuple(primary_xmp),
        primary_iso_segments=tuple(primary_iso),
        secondary_xmp_segments=tuple(sec_xmp),
        secondary_iso_segments=tuple(sec_iso),
        gainmap_jpeg=gainmap_jpeg,
        neutral_byte=neutral_byte,
        gain_map_min=g_min,
        gain_map_max=g_max,
        gamma=g_gam,
    )


def is_gainmap_jpeg(data: bytes) -> bool:
    """Return True if JPEG bytes contain a valid dual-frame ISO 21496-1 / Ultra HDR Gain Map."""
    return extract_gainmap_bundle(data) is not None


def _rebuild_gainmap_payload(
    bundle: GainMapBundle,
    *,
    src_w: int,
    src_h: int,
    canvas_w: int,
    canvas_h: int,
    paste_x: int,
    paste_y: int,
    rotate_src_270_then_canvas_90: bool = False,
    gm_quality: int = 85,
) -> bytes:
    """Pad secondary Gain Map canvas with zero-gain neutral_byte to clamp borders to SDR."""
    with Image.open(io.BytesIO(bundle.gainmap_jpeg)) as gm_src:
        gm_mode = gm_src.mode if gm_src.mode in ("L", "RGB") else "L"
        gm_img = gm_src.convert(gm_mode)
        if rotate_src_270_then_canvas_90:
            gm_img = gm_img.transpose(Image.Transpose.ROTATE_270)
        gm_w, gm_h = gm_img.size

        scale_x = gm_w / max(1, src_w)
        scale_y = gm_h / max(1, src_h)
        new_cw = max(gm_w + 1, round(canvas_w * scale_x))
        new_ch = max(gm_h + 1, round(canvas_h * scale_y))
        px = max(0, min(new_cw - gm_w, round(paste_x * scale_x)))
        py = max(0, min(new_ch - gm_h, round(paste_y * scale_y)))

        fill: int | tuple[int, int, int] = (
            bundle.neutral_byte
            if gm_mode == "L"
            else (bundle.neutral_byte, bundle.neutral_byte, bundle.neutral_byte)
        )
        new_gm = Image.new(gm_mode, (new_cw, new_ch), fill)
        new_gm.paste(gm_img, (px, py))
        if rotate_src_270_then_canvas_90:
            new_gm = new_gm.transpose(Image.Transpose.ROTATE_90)

        buf = io.BytesIO()
        new_gm.save(buf, format="JPEG", quality=gm_quality)
        raw_gm = _strip_existing_hdr_and_mpf_segments(buf.getvalue())

    sec_headers = list(bundle.secondary_xmp_segments) + list(bundle.secondary_iso_segments)
    return _inject_segments_after_soi(raw_gm, sec_headers)


def composite_gainmap_jpeg(
    new_primary_jpeg: bytes,
    bundle: GainMapBundle,
    *,
    src_w: int,
    src_h: int,
    canvas_w: int,
    canvas_h: int,
    paste_x: int,
    paste_y: int,
    rotate_src_270_then_canvas_90: bool = False,
    gm_quality: int = 85,
) -> bytes:
    """Re-wrap a newly composited SDR primary JPEG with an SDR-clamped Gain Map secondary JPEG."""
    new_gainmap = _rebuild_gainmap_payload(
        bundle,
        src_w=src_w,
        src_h=src_h,
        canvas_w=canvas_w,
        canvas_h=canvas_h,
        paste_x=paste_x,
        paste_y=paste_y,
        rotate_src_270_then_canvas_90=rotate_src_270_then_canvas_90,
        gm_quality=gm_quality,
    )

    clean_primary = _strip_existing_hdr_and_mpf_segments(new_primary_jpeg)

    patched_xmp_segs: list[bytes] = []
    for seg in bundle.primary_xmp_segments:
        raw_payload = seg[4:]
        updated_payload = _update_gcontainer_gainmap_length(raw_payload, len(new_gainmap))
        patched_xmp_segs.append(_wrap_segment(0xE1, updated_payload))

    prefix_headers = patched_xmp_segs + list(bundle.primary_iso_segments)
    # MPF APP2 will sit right after SOI + prefix_headers:
    mpf_seg_start = 2 + sum(len(s) for s in prefix_headers)
    mpf_tiff_offset = mpf_seg_start + 2 + 2 + len(_MPF_PREFIX)

    # First pass with placeholder MPF to compute exact primary length (size is constant for 2 images).
    placeholder_mpf = build_mpf_app2_segment(0, len(new_gainmap), 0)
    primary_total_size = len(clean_primary) + sum(len(s) for s in prefix_headers) + len(placeholder_mpf)
    gainmap_offset_from_tiff = primary_total_size - mpf_tiff_offset

    real_mpf = build_mpf_app2_segment(
        primary_total_size,
        len(new_gainmap),
        gainmap_offset_from_tiff,
    )
    assert len(real_mpf) == len(placeholder_mpf)

    final_primary = _inject_segments_after_soi(clean_primary, [*prefix_headers, real_mpf])
    assert len(final_primary) == primary_total_size
    return final_primary + new_gainmap
