#!/usr/bin/env python3
"""Collect mac-server CPU load, memory/swap, disk, and temperature telemetry.

Appends JSONL benchmark samples to `<data_root>/benchmarks/mac-server-telemetry.jsonl`
and exits with code 2 when conservative overload guardrails are breached (ADR-010).
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any


def _read_proc_stat() -> tuple[int, int] | None:
    stat_path = Path("/proc/stat")
    if not stat_path.is_file():
        return None
    for line in stat_path.read_text(encoding="utf-8").splitlines():
        if line.startswith("cpu "):
            parts = [int(x) for x in line.split()[1:]]
            idle = parts[3] + (parts[4] if len(parts) > 4 else 0)
            total = sum(parts)
            return total, idle
    return None


def _sample_cpu_percent(interval_s: float = 0.5) -> float | None:
    s1 = _read_proc_stat()
    if s1 is None:
        return None
    time.sleep(interval_s)
    s2 = _read_proc_stat()
    if s2 is None:
        return None
    total_delta = s2[0] - s1[0]
    idle_delta = s2[1] - s1[1]
    if total_delta <= 0:
        return 0.0
    return round(100.0 * (total_delta - idle_delta) / total_delta, 2)


def _read_meminfo_mib() -> dict[str, float]:
    meminfo_path = Path("/proc/meminfo")
    raw_kb: dict[str, int] = {}
    for line in meminfo_path.read_text(encoding="utf-8").splitlines():
        if ":" not in line:
            continue
        k, rest = line.split(":", 1)
        tok = rest.strip().split()[0]
        if tok.isdigit():
            raw_kb[k] = int(tok)

    total_kb = raw_kb.get("MemTotal", 0)
    avail_kb = raw_kb.get("MemAvailable", raw_kb.get("MemFree", 0))
    used_kb = max(0, total_kb - avail_kb)
    swap_total_kb = raw_kb.get("SwapTotal", 0)
    swap_free_kb = raw_kb.get("SwapFree", 0)
    swap_used_kb = max(0, swap_total_kb - swap_free_kb)
    return {
        "mem_total_mib": round(total_kb / 1024.0, 1),
        "mem_used_mib": round(used_kb / 1024.0, 1),
        "mem_available_mib": round(avail_kb / 1024.0, 1),
        "swap_used_mib": round(swap_used_kb / 1024.0, 1),
    }


def _read_cpu_temp_c() -> float | None:
    thermal_root = Path("/sys/class/thermal")
    if not thermal_root.is_dir():
        return None

    pkg_temps: list[float] = []
    other_temps: list[float] = []
    for zone in sorted(thermal_root.glob("thermal_zone*")):
        type_file = zone / "type"
        temp_file = zone / "temp"
        if not temp_file.is_file():
            continue
        try:
            raw_val = int(temp_file.read_text(encoding="utf-8").strip())
        except (OSError, ValueError):
            continue
        if raw_val <= 0 or raw_val > 150000:
            continue
        temp_c = round(raw_val / 1000.0, 1)
        ztype = (
            type_file.read_text(encoding="utf-8").strip()
            if type_file.is_file()
            else ""
        )
        if ztype == "x86_pkg_temp":
            pkg_temps.append(temp_c)
        elif "cpu" in ztype.lower() or "acpitz" in ztype.lower() or "core" in ztype.lower():
            other_temps.append(temp_c)

    if pkg_temps:
        return max(pkg_temps)
    if other_temps:
        return max(other_temps)
    return None


def _read_container_stats(container_name: str = "gss-film-lab-backend") -> dict[str, str] | None:
    if shutil.which("docker") is None:
        return None
    proc = subprocess.run(
        [
            "docker",
            "stats",
            "--no-stream",
            "--format",
            "{{.CPUPerc}}|{{.MemUsage}}",
            container_name,
        ],
        capture_output=True,
        text=True,
        check=False,
        timeout=10,
    )
    if proc.returncode != 0:
        return None
    line = proc.stdout.strip()
    if "|" not in line:
        return None
    cpu_perc, mem_usage = line.split("|", 1)
    return {"cpu_percent": cpu_perc.strip(), "mem_usage": mem_usage.strip()}


def collect_telemetry(
    *,
    data_root: Path,
    phase: str,
    max_temp: float,
    max_load: float,
    min_avail_mem_mib: float,
) -> dict[str, Any]:
    load1, load5, load15 = os.getloadavg()
    cpu_percent = _sample_cpu_percent()
    mem = _read_meminfo_mib()
    cpu_temp_c = _read_cpu_temp_c()

    du_target = data_root if data_root.exists() else data_root.parent
    disk_free_gib = round(shutil.disk_usage(du_target).free / (1024**3), 2)
    container_stats = _read_container_stats()

    alerts: list[str] = []
    if cpu_temp_c is not None and cpu_temp_c >= max_temp:
        alerts.append(f"cpu_temp_c={cpu_temp_c:.1f} >= {max_temp:.1f}")
    if load1 >= max_load:
        alerts.append(f"loadavg_1m={load1:.2f} >= {max_load:.2f}")
    if mem["mem_available_mib"] <= min_avail_mem_mib:
        alerts.append(
            f"mem_available_mib={mem['mem_available_mib']:.1f} <= {min_avail_mem_mib:.1f}"
        )

    return {
        "timestamp": datetime.now(UTC).isoformat(),
        "hostname": socket.gethostname(),
        "phase": phase,
        "loadavg_1m": round(load1, 2),
        "loadavg_5m": round(load5, 2),
        "loadavg_15m": round(load15, 2),
        "cpu_percent": cpu_percent,
        **mem,
        "cpu_temp_c": cpu_temp_c,
        "disk_free_gib": disk_free_gib,
        "container_stats": container_stats,
        "thresholds": {
            "max_temp_c": max_temp,
            "max_load_1m": max_load,
            "min_avail_mem_mib": min_avail_mem_mib,
        },
        "alert_triggered": bool(alerts),
        "alerts": alerts,
    }


def main() -> int:
    default_root = Path(os.environ.get("DATA_ROOT", str(Path.home() / "film-lab-data")))
    parser = argparse.ArgumentParser(
        description="Collect and persist mac-server CPU/RAM/temperature telemetry."
    )
    parser.add_argument("--data-root", default=str(default_root))
    parser.add_argument("--phase", required=True)
    parser.add_argument("--max-temp", type=float, default=80.0)
    parser.add_argument("--max-load", type=float, default=3.0)
    parser.add_argument("--min-avail-mem-mib", type=float, default=1500.0)
    args = parser.parse_args()

    data_root = Path(args.data_root).expanduser().resolve()
    benchmarks_dir = data_root / "benchmarks"
    benchmarks_dir.mkdir(parents=True, exist_ok=True)
    jsonl_path = benchmarks_dir / "mac-server-telemetry.jsonl"

    record = collect_telemetry(
        data_root=data_root,
        phase=args.phase,
        max_temp=args.max_temp,
        max_load=args.max_load,
        min_avail_mem_mib=args.min_avail_mem_mib,
    )
    with jsonl_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")

    temp_str = f"{record['cpu_temp_c']}°C" if record["cpu_temp_c"] is not None else "n/a"
    status_str = "ALERT" if record["alert_triggered"] else "OK"
    print(
        f"[{status_str}] phase={record['phase']} host={record['hostname']} "
        f"load={record['loadavg_1m']}/{record['loadavg_5m']}/{record['loadavg_15m']} "
        f"cpu={record['cpu_percent']}% avail_mem={record['mem_available_mib']}MiB "
        f"swap_used={record['swap_used_mib']}MiB temp={temp_str} "
        f"disk_free={record['disk_free_gib']}GiB container={record['container_stats']}"
    )
    if record["alert_triggered"]:
        print(f"OVERLOAD GUARDRAIL TRIGGERED: {', '.join(record['alerts'])}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
