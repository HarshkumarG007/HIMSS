export const DEFAULT_FACILITY_TIMEZONE = "Asia/Kolkata";

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates that a string is a recognized IANA time zone (e.g. "Asia/Kolkata", "America/New_York").
 */
export function isValidIanaTimezone(tz: string): boolean {
  if (!tz || typeof tz !== "string" || tz.trim().length === 0 || tz.trim().length > 64) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz.trim() }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function assertIanaTimezone(tz: string | null | undefined): string {
  const candidate = (tz ?? "").trim() || DEFAULT_FACILITY_TIMEZONE;
  if (!isValidIanaTimezone(candidate)) {
    throw new Error(`Invalid IANA timezone: "${candidate}"`);
  }
  return candidate;
}

/**
 * Formats a UTC instant into YYYY-MM-DD in the facility's local IANA time zone.
 */
export function getLocalDateKey(date: Date, timeZone: string = DEFAULT_FACILITY_TIMEZONE): string {
  const tz = assertIanaTimezone(timeZone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const d = parts.find((p) => p.type === "day")?.value;
  if (!y || !m || !d) {
    throw new Error(`Failed formatting local date key in timezone ${tz}`);
  }
  return `${y}-${m}-${d}`;
}

/**
 * Returns local calendar weekday (0 = Sunday .. 6 = Saturday) for a YYYY-MM-DD service date.
 */
export function getLocalWeekday(dateKey: string): number {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new Error(`Invalid service date key: "${dateKey}"`);
  }
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

/**
 * Advances a YYYY-MM-DD calendar date by `deltaDays` (pure calendar arithmetic, DST-proof).
 */
export function addLocalDays(dateKey: string, deltaDays: number): string {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new Error(`Invalid service date key: "${dateKey}"`);
  }
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  const yy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function getTimezoneOffsetMs(utcInstant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(utcInstant);
  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const hourRaw = num("hour");
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const asUtc = Date.UTC(num("year"), num("month") - 1, num("day"), hour, num("minute"), num("second"));
  return asUtc - utcInstant.getTime();
}

/**
 * Converts a facility-local calendar date (`YYYY-MM-DD`) and minute offset (`0..1440`)
 * into an exact UTC `Date` instant, correctly handling DST transitions via two-pass offset resolution.
 */
export function localDateTimeToUtc(
  dateKey: string,
  minuteOfDay: number,
  timeZone: string = DEFAULT_FACILITY_TIMEZONE
): Date {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new Error(`Invalid service date key: "${dateKey}"`);
  }
  if (!Number.isInteger(minuteOfDay) || minuteOfDay < 0 || minuteOfDay > 1440) {
    throw new Error(`Invalid minuteOfDay: ${minuteOfDay}`);
  }
  const tz = assertIanaTimezone(timeZone);
  const [y, m, d] = dateKey.split("-").map(Number);
  const hours = Math.floor(minuteOfDay / 60);
  const minutes = minuteOfDay % 60;
  const guessUtcMs = Date.UTC(y, m - 1, d, hours, minutes, 0, 0);
  const offset1 = getTimezoneOffsetMs(new Date(guessUtcMs), tz);
  const refinedUtcMs = guessUtcMs - offset1;
  const offset2 = getTimezoneOffsetMs(new Date(refinedUtcMs), tz);
  return new Date(guessUtcMs - offset2);
}

/**
 * Formats integer minutes since midnight (e.g. 540 -> "09:00").
 */
export function formatMinuteLocal(minuteOfDay: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.floor(minuteOfDay)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function deriveDepartmentPrefix(code: string): string {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (clean.slice(0, 4) || "OPD").trim();
}
