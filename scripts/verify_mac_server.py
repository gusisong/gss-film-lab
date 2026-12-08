#!/usr/bin/env python3
"""Standalone stdlib smoke & latency verifier for mac-server Film Lab deployment.

Zero third-party dependencies so it can execute directly under the Fedora host Python.
Appends a summary JSONL entry to `<data_root>/benchmarks/mac-server-verify.jsonl`.
"""

from __future__ import annotations

import argparse
import http.cookiejar
import json
import os
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


def _log(msg: str) -> None:
    ts = datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S UTC")
    print(f"[{ts}] {msg}", flush=True)


def _request(
    opener: urllib.request.OpenerDirector,
    url: str,
    *,
    method: str = "GET",
    json_body: dict[str, Any] | None = None,
    timeout: float = 15.0,
) -> tuple[int, dict[str, str], bytes, float]:
    data = None
    headers: dict[str, str] = {}
    if json_body is not None:
        data = json.dumps(json_body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    t0 = time.perf_counter()
    try:
        with opener.open(req, timeout=timeout) as resp:
            body = resp.read()
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, resp_headers, body, latency_ms
    except urllib.error.HTTPError as exc:
        body = exc.read()
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        resp_headers = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
        return exc.code, resp_headers, body, latency_ms


def run_checks(base_url: str, *, pin: str | None = None) -> dict[str, Any]:
    base = base_url.rstrip("/")
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    checks: list[dict[str, Any]] = []
    t_all0 = time.perf_counter()

    def _record(name: str, ok: bool, status_code: int, latency_ms: float, detail: str = "") -> None:
        entry = {
            "name": name,
            "ok": ok,
            "status_code": status_code,
            "latency_ms": latency_ms,
            "detail": detail,
        }
        checks.append(entry)
        tag = "PASS" if ok else "FAIL"
        suffix = f" ({detail})" if detail else ""
        _log(f"[{tag}] {name} status={status_code} latency={latency_ms:.2f}ms{suffix}")

    # 1. GET /api/v1/system/ping
    try:
        st, _hdrs, body, ms = _request(opener, f"{base}/api/v1/system/ping")
        payload = json.loads(body.decode("utf-8"))
        ok = st == 200 and bool(payload.get("ok") or payload.get("status") == "ok")
        _record("system_ping", ok, st, ms)
    except Exception as exc:
        _record("system_ping", False, 0, 0.0, str(exc))

    # 2. GET /
    try:
        st, hdrs, body, ms = _request(opener, f"{base}/")
        cc = hdrs.get("cache-control", "")
        ok = st == 200 and "no-cache" in cc.lower() and len(body) > 0
        _record("index_html", ok, st, ms, f"cache-control={cc!r}")
    except Exception as exc:
        _record("index_html", False, 0, 0.0, str(exc))

    # 3. GET /manifest.webmanifest
    try:
        st, hdrs, body, ms = _request(opener, f"{base}/manifest.webmanifest")
        cc = hdrs.get("cache-control", "")
        manifest = json.loads(body.decode("utf-8"))
        bg = manifest.get("background_color", "")
        ok = st == 200 and "no-cache" in cc.lower() and bg.upper() == "#12110F"
        _record("manifest_webmanifest", ok, st, ms, f"bg={bg!r} cache-control={cc!r}")
    except Exception as exc:
        _record("manifest_webmanifest", False, 0, 0.0, str(exc))

    # 4. GET /api/v1/auth/session
    try:
        st, _hdrs, body, ms = _request(opener, f"{base}/api/v1/auth/session")
        payload = json.loads(body.decode("utf-8"))
        ok = st == 200 and "authenticated" in payload
        _record("auth_session", ok, st, ms, f"authenticated={payload.get('authenticated')}")
    except Exception as exc:
        _record("auth_session", False, 0, 0.0, str(exc))

    # 5. Optional authenticated smoke checks (PIN is never logged)
    if pin:
        login_ok = False
        try:
            st, _hdrs, _body, ms = _request(
                opener, f"{base}/api/v1/auth/login", method="POST", json_body={"pin": pin}
            )
            login_ok = st == 200
            _record("auth_login", login_ok, st, ms)
        except Exception as exc:
            _record("auth_login", False, 0, 0.0, str(exc))

        if login_ok:
            for ep_name, path in (
                ("rolls_list", "/api/v1/rolls"),
                ("stats_archive", "/api/v1/stats/archive"),
                ("modal_status", "/api/v1/modal/status"),
                ("system_storage", "/api/v1/system/storage"),
            ):
                try:
                    st, _hdrs, body, ms = _request(opener, f"{base}{path}")
                    json.loads(body.decode("utf-8"))
                    _record(ep_name, st == 200, st, ms)
                except Exception as exc:
                    _record(ep_name, False, 0, 0.0, str(exc))

    total_ms = round((time.perf_counter() - t_all0) * 1000.0, 2)
    passed = sum(1 for c in checks if c["ok"])
    all_ok = passed == len(checks) and len(checks) > 0
    return {
        "timestamp": datetime.now(UTC).isoformat(),
        "base_url": base,
        "authenticated_checks": bool(pin),
        "total_checks": len(checks),
        "passed_checks": passed,
        "all_passed": all_ok,
        "total_latency_ms": total_ms,
        "checks": checks,
    }


def main() -> int:
    default_data_root = Path(os.environ.get("DATA_ROOT", str(Path.home() / "film-lab-data")))
    parser = argparse.ArgumentParser(description="Verify live mac-server Film Lab deployment.")
    parser.add_argument("--base-url", default="http://127.0.0.1:8091")
    parser.add_argument("--data-root", default=str(default_data_root))
    parser.add_argument(
        "--out-jsonl",
        default=None,
        help="Defaults to <data-root>/benchmarks/mac-server-verify.jsonl; pass '' to skip.",
    )
    args = parser.parse_args()

    pin = os.environ.get("FILM_LAB_TEST_PIN", "").strip() or None
    _log(f"Starting mac-server verification against {args.base_url} (auth_checks={bool(pin)})")
    summary = run_checks(args.base_url, pin=pin)

    out_jsonl = (
        args.out_jsonl
        if args.out_jsonl is not None
        else str(Path(args.data_root).expanduser().resolve() / "benchmarks" / "mac-server-verify.jsonl")
    )
    if out_jsonl:
        jsonl_path = Path(out_jsonl).expanduser().resolve()
        jsonl_path.parent.mkdir(parents=True, exist_ok=True)
        with jsonl_path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(summary, ensure_ascii=False) + "\n")
        _log(f"Appended verification record to {jsonl_path}")

    _log(
        f"Completed: {summary['passed_checks']}/{summary['total_checks']} passed "
        f"in {summary['total_latency_ms']:.2f}ms"
    )
    return 0 if summary["all_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
