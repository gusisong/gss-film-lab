/**
 * Consistent EXIF local-wall-clock vs UTC timestamp formatting helpers.
 * - EXIF `captured_at` represents camera wall-clock local time and must NOT be timezone-shifted.
 * - `created_at` is UTC ISO-8601 (naive or Z-suffixed) and is converted to device local timezone.
 */

interface CalendarParts {
  year: string;
  month: string;
  day: string;
}

const DATE_PREFIX_RE = /^(\d{4})[-:](\d{2})[-:](\d{2})/;
const DATETIME_PREFIX_RE = /^(\d{4})[-:](\d{2})[-:](\d{2})(?:[T\s](\d{2}):(\d{2}))?/;
const HAS_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

function extractWallClockDate(raw: string): CalendarParts | null {
  const m = raw.trim().match(DATE_PREFIX_RE);
  if (!m) return null;
  return { year: m[1], month: m[2], day: m[3] };
}

function parseUtcToLocalParts(raw: string): CalendarParts | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const iso = HAS_TZ_RE.test(trimmed)
    ? trimmed
    : `${trimmed.replace(" ", "T")}Z`;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return extractWallClockDate(trimmed);
  }
  return {
    year: String(dt.getFullYear()),
    month: String(dt.getMonth() + 1).padStart(2, "0"),
    day: String(dt.getDate()).padStart(2, "0"),
  };
}

function resolveRollDateParts(
  capturedAt: string | null | undefined,
  createdAt: string
): CalendarParts | null {
  if (capturedAt) {
    const exifParts = extractWallClockDate(capturedAt);
    if (exifParts) return exifParts;
  }
  return parseUtcToLocalParts(createdAt);
}

export function formatRollDateFull(
  capturedAt: string | null | undefined,
  createdAt: string
): string {
  const parts = resolveRollDateParts(capturedAt, createdAt);
  if (parts) return `${parts.year}.${parts.month}.${parts.day}`;
  return (capturedAt ?? createdAt).slice(0, 10).replace(/-/g, ".");
}

export function formatRollMonthDay(
  capturedAt: string | null | undefined,
  createdAt: string
): string {
  const parts = resolveRollDateParts(capturedAt, createdAt);
  if (parts) return `${parts.month}.${parts.day}`;
  return (capturedAt ?? createdAt).slice(5, 10).replace(/-/g, ".");
}

export function getRollYearMonth(
  capturedAt: string | null | undefined,
  createdAt: string,
  fallbackYearMonth?: string
): string {
  const parts = resolveRollDateParts(capturedAt, createdAt);
  if (parts) return `${parts.year}-${parts.month}`;
  if (fallbackYearMonth) return fallbackYearMonth;
  return (capturedAt ?? createdAt).slice(0, 7);
}

export function formatFrameDateTimeShort(
  capturedAt: string | null | undefined
): string {
  if (!capturedAt) return "";
  const m = capturedAt.trim().match(DATETIME_PREFIX_RE);
  if (!m) return "";
  const datePart = `${m[1].slice(2)}/${m[2]}/${m[3]}`;
  if (m[4] && m[5]) {
    return `${datePart} ${m[4]}:${m[5]}`;
  }
  return datePart;
}

export function formatExifSummary(
  parts: Array<string | number | null | undefined>
): string {
  return parts
    .map((p) => (p === null || p === undefined ? "" : String(p).trim()))
    .filter((p) => p.length > 0)
    .join(" · ");
}
