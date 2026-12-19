const DOW_LABELS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

/** Format `YYYY-MM-DD` (or `UNDATED`) into `2026.07.26 · SUN` using wall-clock date without TZ shift. */
export function formatDayHeaderLabel(dateKey: string): string {
  if (!dateKey || dateKey === "UNDATED") return "UNDATED";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day);
  const dow = DOW_LABELS[dt.getDay()] ?? "";
  return dow ? `${match[1]}.${match[2]}.${match[3]} · ${dow}` : `${match[1]}.${match[2]}.${match[3]}`;
}

/** Format `YYYY-MM-DD` into compact pill label `YY.MM.DD` (e.g. `26.07.26`) to avoid cross-year ambiguity. */
export function formatDayPillLabel(dateKey: string): string {
  if (!dateKey || dateKey === "UNDATED") return "N/A";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  return `${match[1].slice(2)}.${match[2]}.${match[3]}`;
}

/** Strip trailing file extension for compact tile captions (e.g. `L1000072.DNG` -> `L1000072`). */
export function stripFileExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return filename;
  return filename.slice(0, dot);
}
