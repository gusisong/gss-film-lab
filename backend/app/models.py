"""SQLAlchemy 2.0 ORM models for Film Lab control plane."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utcnow() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(UTC)


def new_id() -> str:
    """Return a compact hex UUID primary key."""
    return uuid4().hex


class Roll(Base):
    __tablename__ = "rolls"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    slug: Mapped[str] = mapped_column(String(160), unique=True, index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    default_stock: Mapped[str] = mapped_column(String(64), nullable=False, default="kodak_portra_400")
    output_medium: Mapped[str | None] = mapped_column(String(48), nullable=True)
    stock_locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    exposure_rating: Mapped[str] = mapped_column(String(32), nullable=False, default="box")
    process_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="normal")
    auto_exposure: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    auto_created: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    raw_purged: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ai_recommendation_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    donor_shell_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    donor_shell_stock: Mapped[str | None] = mapped_column(String(64), nullable=True)
    donor_shell_dx_mismatch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    donor_shell_peeled_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    frames: Mapped[list[Frame]] = relationship(
        "Frame",
        back_populates="roll",
        cascade="all, delete-orphan",
        order_by="Frame.frame_index",
    )


class Frame(Base):
    __tablename__ = "frames"
    __table_args__ = (
        UniqueConstraint("roll_id", "sha256", name="uq_frames_roll_sha256"),
        UniqueConstraint("roll_id", "frame_index", name="uq_frames_roll_index"),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    roll_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("rolls.id", ondelete="CASCADE"), index=True, nullable=False
    )
    frame_index: Mapped[int] = mapped_column(Integer, nullable=False)
    frame_number: Mapped[str] = mapped_column(String(8), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)

    camera_model: Mapped[str] = mapped_column(String(120), nullable=False, default="Leica M10")
    lens_model: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    lens_code_6bit: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    shutter_speed: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    aperture: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    iso: Mapped[int] = mapped_column(Integer, nullable=False, default=100)
    captured_at: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    width: Mapped[int] = mapped_column(Integer, nullable=False, default=5976)
    height: Mapped[int] = mapped_column(Integer, nullable=False, default=3992)

    selected_for_print: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    params_json: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="latent_ready", index=True)
    print_dirty: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    render_generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    raw_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    latent_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    latent_thumb_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    contact_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    contact_thumb_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    baseline_contact_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    baseline_generation: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    print_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    print_paper_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    print_35mm_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    linear_proxy_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    as_shot_kelvin: Mapped[float | None] = mapped_column(Float, nullable=True)
    hdr_gainmap_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    ai_caption: Mapped[str | None] = mapped_column(Text, nullable=True)
    immich_paper_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    immich_35mm_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    border_35mm_status: Mapped[str] = mapped_column(String(32), nullable=False, default="none")
    recipe_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)

    last_compute_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    roll: Mapped[Roll] = relationship("Roll", back_populates="frames")


class UploadSession(Base):
    __tablename__ = "upload_sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    roll_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("rolls.id", ondelete="CASCADE"), index=True, nullable=False
    )
    target_roll_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("rolls.id", ondelete="CASCADE"), index=True, nullable=False
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    total_size: Mapped[int] = mapped_column(Integer, nullable=False)
    chunk_size: Mapped[int] = mapped_column(Integer, nullable=False)
    total_chunks: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    uploaded_chunks_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="uploading", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class RenderJob(Base):
    __tablename__ = "render_jobs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=new_id)
    frame_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("frames.id", ondelete="CASCADE"), index=True, nullable=False
    )
    batch_id: Mapped[str | None] = mapped_column(String(48), index=True, nullable=True)
    output_mode: Mapped[str] = mapped_column(String(16), nullable=False)
    generation: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    params_json: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="queued", index=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    hardware_profile: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    compute_seconds: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    cold_start_seconds: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    estimated_cost_usd: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class ModalUsageLedger(Base):
    __tablename__ = "modal_usage_ledger"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    billing_month: Mapped[str] = mapped_column(String(7), index=True, nullable=False)
    job_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    frame_id: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    output_mode: Mapped[str] = mapped_column(String(16), nullable=False)
    hardware_profile: Mapped[str] = mapped_column(String(64), nullable=False)
    compute_seconds: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    cold_start_seconds: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    estimated_cost_usd: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class SystemState(Base):
    __tablename__ = "system_state"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    value_json: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class RawLibraryAsset(Base):
    """Persistent SHA-256 and EXIF index for the unified ~/RawFiles authoritative library."""

    __tablename__ = "raw_library_assets"

    relpath: Mapped[str] = mapped_column(String(512), primary_key=True)
    sha256: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    mtime_ns: Mapped[int] = mapped_column(BigInteger, nullable=False)
    ext: Mapped[str] = mapped_column(String(16), nullable=False)
    importable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    unsupported_reason: Mapped[str | None] = mapped_column(String(64), nullable=True)
    camera_model: Mapped[str] = mapped_column(String(128), nullable=False, default="")
    captured_at: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    capture_date: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    has_preview: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    linear_proxy_relpath: Mapped[str | None] = mapped_column(String(512), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class PushSubscription(Base):
    """Persisted iOS/desktop Web Push subscription and per-event delivery preferences."""

    __tablename__ = "push_subscriptions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    endpoint: Mapped[str] = mapped_column(String(1024), unique=True, nullable=False)
    p256dh: Mapped[str] = mapped_column(String(256), nullable=False)
    auth: Mapped[str] = mapped_column(String(128), nullable=False)
    device_label: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    user_agent: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    preferences_json: Mapped[str] = mapped_column(Text, nullable=False)
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class RenderBatch(Base):
    """Aggregates one user-triggered DEV/RE-ROLL/PRINT/24M dispatch for single-summary push."""

    __tablename__ = "render_batches"

    id: Mapped[str] = mapped_column(String(48), primary_key=True, default=new_id)
    roll_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("rolls.id", ondelete="CASCADE"), index=True, nullable=False
    )
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    roll_title: Mapped[str] = mapped_column(String(120), nullable=False)
    stock_id: Mapped[str] = mapped_column(String(64), nullable=False)
    exposure_rating: Mapped[str] = mapped_column(String(32), nullable=False, default="box")
    process_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="normal")
    frame_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    frame_number: Mapped[str | None] = mapped_column(String(8), nullable=True)
    total_jobs: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    notified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class BackgroundJob(Base):
    """Persisted async job for Printer's Note AI, Test Strip, and RAW Library batch imports."""

    __tablename__ = "background_jobs"

    id: Mapped[str] = mapped_column(String(48), primary_key=True, default=new_id)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    roll_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("rolls.id", ondelete="CASCADE"), index=True, nullable=False
    )
    frame_id: Mapped[str | None] = mapped_column(String(32), index=True, nullable=True)
    dedup_key: Mapped[str] = mapped_column(String(160), index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(24), index=True, nullable=False, default="queued")
    progress_done: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    progress_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    result_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class ShellCollectionRecord(Base):
    """Permanent donor shell museum record (intentionally decoupled from Roll cascade deletes)."""

    __tablename__ = "shell_collection_records"
    __table_args__ = (
        UniqueConstraint(
            "roll_id",
            "shell_id",
            "source_stock",
            name="uq_shell_collection_roll_shell_stock",
        ),
    )

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    shell_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    roll_id: Mapped[str | None] = mapped_column(String(32), index=True, nullable=True)
    roll_title: Mapped[str] = mapped_column(String(120), nullable=False)
    source_stock: Mapped[str] = mapped_column(String(64), nullable=False)
    dx_mismatch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    peeled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
