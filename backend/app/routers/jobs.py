"""Background async job status and discovery endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.auth import require_auth
from app.db import get_db
from app.schemas import BackgroundJobKind, BackgroundJobRecord
from app.services.background_jobs import BackgroundJobManager

router = APIRouter(
    prefix="/api/v1/jobs",
    tags=["jobs"],
    dependencies=[Depends(require_auth)],
)


def _get_job_manager(request: Request) -> BackgroundJobManager:
    return request.app.state.job_manager


@router.get("/active", response_model=list[BackgroundJobRecord])
def list_active_jobs(
    request: Request,
    roll_id: str | None = Query(default=None),
    kind: BackgroundJobKind | None = Query(default=None),
    include_recent: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> list[BackgroundJobRecord]:
    manager = _get_job_manager(request)
    return manager.list_active_jobs(
        db,
        roll_id=roll_id,
        kind=kind,
        include_recent=include_recent,
    )


@router.get("/{job_id}", response_model=BackgroundJobRecord)
def get_job(
    job_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> BackgroundJobRecord:
    manager = _get_job_manager(request)
    return manager.get_job(db, job_id)
