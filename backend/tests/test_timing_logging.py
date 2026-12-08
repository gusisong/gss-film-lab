"""Tests for stage timing instrumentation in RenderProvider and run_golden_suite.py."""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
from pathlib import Path

from app.schemas import DarkroomParams
from app.services.render_provider import MockRenderProvider

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_mock_render_provider_stage_timings(tmp_path: Path) -> None:
    dng_path = tmp_path / "L1000001.DNG"
    dng_path.write_bytes(b"II*\x00")
    provider = MockRenderProvider(simulated_compute_seconds=0.01)

    res = asyncio.run(
        provider.render(
            job_id="timing-test-1",
            dng_path=dng_path,
            params=DarkroomParams(stock="kodak_portra_160"),
            output_mode="contact",
        )
    )

    assert set(res.stage_timings.keys()) == {
        "gc_s",
        "upload_s",
        "rpc_s",
        "download_s",
        "cleanup_s",
        "total_s",
    }
    assert res.stage_timings["total_s"] >= 0.0
    assert res.stage_timings["rpc_s"] >= 0.0


def test_run_golden_suite_mock_timings_and_logs(tmp_path: Path) -> None:
    out_dir = tmp_path / "golden-out"
    timing_jsonl = tmp_path / "benchmarks" / "golden-timings.jsonl"
    script_path = REPO_ROOT / "scripts" / "run_golden_suite.py"

    proc = subprocess.run(
        [
            sys.executable,
            str(script_path),
            "--provider",
            "mock",
            "--max-cases",
            "2",
            "--golden-dir",
            str(tmp_path / "empty-golden"),
            "--out-dir",
            str(out_dir),
            "--timing-jsonl",
            str(timing_jsonl),
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    assert proc.returncode == 0, f"stderr:\n{proc.stderr}\nstdout:\n{proc.stdout}"

    log_file = out_dir / "golden-run.log"
    assert log_file.is_file()
    log_text = log_file.read_text(encoding="utf-8")
    assert "START golden suite" in log_text
    assert "CASE_START 01_provia_100f_slide" in log_text
    assert "CASE_END 02_velvia_50_portrait" in log_text
    assert "FINISH golden suite" in log_text

    summary_path = out_dir / "summary.json"
    assert summary_path.is_file()
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    assert summary["total_cases"] == 2
    assert summary["passed_cases"] == 2
    assert summary["all_passed"] is True
    assert "timings" in summary
    assert "suite_total_s" in summary["timings"]
    for case in summary["cases"]:
        assert "timings" in case
        assert "contact_render_s" in case["timings"]
        assert "print_render_s" in case["timings"]
        assert "case_total_s" in case["timings"]

    assert (out_dir / "golden-report.html").is_file()
    assert timing_jsonl.is_file()
    lines = [line for line in timing_jsonl.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert len(lines) == 1
    jsonl_rec = json.loads(lines[0])
    assert jsonl_rec["cases_run"] == 2
    assert jsonl_rec["all_passed"] is True
    assert "suite_total_s" in jsonl_rec["timings"]
