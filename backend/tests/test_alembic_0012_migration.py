"""Verify Alembic 0012 zero-loss migration: 11 retired stocks remapped, shell dedup, 4 new columns."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from alembic.config import Config

from alembic import command

RETIRED_TO_TARGET: dict[str, str] = {
    "kodak_portra_160": "kodak_portra_400",
    "kodak_portra_800": "kodak_portra_400",
    "kodak_portra_400nc": "kodak_portra_400",
    "kodak_portra_400vc": "kodak_portra_400",
    "kodak_vision3_50d": "kodak_vision3_250d",
    "kodak_vision3_200t": "kodak_vision3_500t",
    "cinestill_50d": "cinestill_400d",
    "fuji_velvia_100": "fuji_velvia_50",
    "fuji_velvia_100f": "fuji_velvia_50",
    "fuji_provia_400x": "fuji_provia_100f",
    "fuji_superia_1600": "fuji_superia_xtra_400",
}


def _alembic_cfg(db_path: Path) -> Config:
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")
    return cfg


def test_alembic_0012_remaps_all_retired_stocks_and_deduplicates_shells(tmp_path: Path) -> None:
    db_path = tmp_path / "m012_test.sqlite"
    cfg = _alembic_cfg(db_path)

    command.upgrade(cfg, "0011_frame_linear_proxy")

    ts = "2026-12-30T12:00:00+00:00"
    conn = sqlite3.connect(str(db_path))
    try:
        # Insert 11 rolls (one per retired stock) + frames + batches + render_jobs
        for idx, (old_stock, _target) in enumerate(RETIRED_TO_TARGET.items(), start=1):
            roll_id = f"roll{idx:02d}"
            frame_id = f"frm{idx:02d}"
            batch_id = f"bat{idx:02d}"
            job_id = f"job{idx:02d}"
            params_json = json.dumps({"stock": old_stock, "exposure_ev": 0.25})
            conn.execute(
                """
                INSERT INTO rolls (
                    id, slug, title, default_stock, stock_locked, exposure_rating,
                    process_mode, auto_exposure, auto_created, raw_purged,
                    donor_shell_dx_mismatch, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 1, 'box', 'normal', 1, 0, 0, 0, ?, ?)
                """,
                (roll_id, f"roll-{idx:02d}", f"Roll {idx}", old_stock, ts, ts),
            )
            conn.execute(
                """
                INSERT INTO frames (
                    id, roll_id, frame_index, frame_number, original_filename, sha256,
                    file_size_bytes, camera_model, lens_model, lens_code_6bit,
                    shutter_speed, aperture, iso, captured_at, width, height,
                    selected_for_print, params_json, status, print_dirty,
                    render_generation, baseline_generation, print_relpath,
                    immich_paper_enabled, immich_35mm_enabled, border_35mm_status,
                    created_at, updated_at
                ) VALUES (?, ?, 1, '01', ?, ?, 1024, 'Leica M10', '', '',
                          '1/125', 'f/4', 100, '', 5976, 3992,
                          1, ?, 'printed', 0, 1, 0, ?, 0, 0, 'none', ?, ?)
                """,
                (
                    frame_id,
                    roll_id,
                    f"L100{idx:04d}.DNG",
                    f"{idx:064d}",
                    params_json,
                    f"prints/{roll_id}/{frame_id}.jpg",
                    ts,
                    ts,
                ),
            )
            conn.execute(
                """
                INSERT INTO render_batches (
                    id, roll_id, kind, roll_title, stock_id, exposure_rating,
                    process_mode, total_jobs, notified, created_at
                ) VALUES (?, ?, 'dev', ?, ?, 'box', 'normal', 1, 0, ?)
                """,
                (batch_id, roll_id, f"Roll {idx}", old_stock, ts),
            )
            conn.execute(
                """
                INSERT INTO render_jobs (
                    id, frame_id, batch_id, output_mode, generation, params_json,
                    status, attempts, hardware_profile, compute_seconds,
                    cold_start_seconds, estimated_cost_usd, created_at, updated_at
                ) VALUES (?, ?, ?, 'print', 1, ?, 'done', 1, 'gpu_t4_cuda', 2.0, 0.0, 0.001, ?, ?)
                """,
                (job_id, frame_id, batch_id, params_json, ts, ts),
            )

        # Colliding shell_collection_records on roll01 / shell "kodak_gold_200":
        # - existing target row: kodak_portra_400
        # - two retired rows that BOTH map to kodak_portra_400
        # - one non-colliding retired row (cinestill_50d -> cinestill_400d)
        conn.execute(
            """
            INSERT INTO shell_collection_records
                (id, shell_id, roll_id, roll_title, source_stock, dx_mismatch, peeled_at)
            VALUES
                ('sc_keep', 'kodak_gold_200', 'roll01', 'Roll 1', 'kodak_portra_400', 0, ?),
                ('sc_dup1', 'kodak_gold_200', 'roll01', 'Roll 1', 'kodak_portra_160', 0, ?),
                ('sc_dup2', 'kodak_gold_200', 'roll01', 'Roll 1', 'kodak_portra_800', 0, ?),
                ('sc_uniq', 'kodak_gold_200', 'roll01', 'Roll 1', 'cinestill_50d', 0, ?)
            """,
            (ts, ts, ts, ts),
        )
        # Two retired rows mapping to the SAME target when NO target existed yet
        conn.execute(
            """
            INSERT INTO shell_collection_records
                (id, shell_id, roll_id, roll_title, source_stock, dx_mismatch, peeled_at)
            VALUES
                ('sc_pair1', 'fuji_c200', 'roll02', 'Roll 2', 'fuji_velvia_100', 0, ?),
                ('sc_pair2', 'fuji_c200', 'roll02', 'Roll 2', 'fuji_velvia_100f', 0, ?)
            """,
            (ts, ts),
        )
        conn.commit()
    finally:
        conn.close()

    # Upgrade to head (0012_fotufilm_engine_migration)
    command.upgrade(cfg, "head")

    conn = sqlite3.connect(str(db_path))
    try:
        # 1. Verify all 4 new columns exist
        def _cols(table: str) -> set[str]:
            return {row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}

        assert "output_medium" in _cols("rolls")
        assert {"hdr_gainmap_enabled", "ai_caption"}.issubset(_cols("frames"))
        assert "linear_proxy_relpath" in _cols("raw_library_assets")

        # 2. Verify all 11 retired stocks remapped cleanly everywhere
        retired_set = set(RETIRED_TO_TARGET.keys())
        for idx, (_old, expected) in enumerate(RETIRED_TO_TARGET.items(), start=1):
            roll_stock = conn.execute(
                "SELECT default_stock FROM rolls WHERE id = ?", (f"roll{idx:02d}",)
            ).fetchone()[0]
            assert roll_stock == expected

            batch_stock = conn.execute(
                "SELECT stock_id FROM render_batches WHERE id = ?", (f"bat{idx:02d}",)
            ).fetchone()[0]
            assert batch_stock == expected

            frame_pj, print_rel = conn.execute(
                "SELECT params_json, print_relpath FROM frames WHERE id = ?",
                (f"frm{idx:02d}",),
            ).fetchone()
            assert json.loads(frame_pj)["stock"] == expected
            assert json.loads(frame_pj)["exposure_ev"] == 0.25
            assert print_rel == f"prints/roll{idx:02d}/frm{idx:02d}.jpg"

            job_pj = conn.execute(
                "SELECT params_json FROM render_jobs WHERE id = ?", (f"job{idx:02d}",)
            ).fetchone()[0]
            assert json.loads(job_pj)["stock"] == expected

        # 3. Verify deduplicated shell_collection_records
        shell_rows = conn.execute(
            "SELECT roll_id, shell_id, source_stock FROM shell_collection_records"
        ).fetchall()
        assert all(src not in retired_set for _, _, src in shell_rows)
        assert sorted(shell_rows) == sorted(
            [
                ("roll01", "kodak_gold_200", "kodak_portra_400"),
                ("roll01", "kodak_gold_200", "cinestill_400d"),
                ("roll02", "fuji_c200", "fuji_velvia_50"),
            ]
        )
    finally:
        conn.close()

    # Verify clean downgrade back to 0011_frame_linear_proxy
    command.downgrade(cfg, "0011_frame_linear_proxy")
    conn = sqlite3.connect(str(db_path))
    try:
        assert "output_medium" not in {
            row[1] for row in conn.execute("PRAGMA table_info(rolls)").fetchall()
        }
        assert "hdr_gainmap_enabled" not in {
            row[1] for row in conn.execute("PRAGMA table_info(frames)").fetchall()
        }
        assert "ai_caption" not in {
            row[1] for row in conn.execute("PRAGMA table_info(frames)").fetchall()
        }
        assert "linear_proxy_relpath" not in {
            row[1] for row in conn.execute("PRAGMA table_info(raw_library_assets)").fetchall()
        }
    finally:
        conn.close()
