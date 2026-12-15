export const IST_TIMEZONE = "Asia/Kolkata";

const YEAR_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
});

const DATE_KEY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const TIME_HHMM_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: IST_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function getIstYear(date: Date = new Date()): number {
  return Number(YEAR_FORMATTER.format(date));
}

export function getIstDateKey(date: Date = new Date()): string {
  return DATE_KEY_FORMATTER.format(date);
}

export function getIstTimeHHMM(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "09:00";
  return TIME_HHMM_FORMATTER.format(date);
}

export function getIstDayRange(dateStr?: string): { gte: Date; lte: Date } {
  const target =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
      ? dateStr.trim()
      : getIstDateKey();

  return {
    gte: new Date(`${target}T00:00:00.000+05:30`),
    lte: new Date(`${target}T23:59:59.999+05:30`),
  };
}

export function istDateTimeToIso(dateKey: string, timeHHMM: string): string {
  return new Date(`${dateKey}T${timeHHMM}:00.000+05:30`).toISOString();
}

export function computeStayDays(
  admissionAt: string | Date,
  endAt: string | Date = new Date()
): number {
  const start = typeof admissionAt === "string" ? new Date(admissionAt) : admissionAt;
  const end = typeof endAt === "string" ? new Date(endAt) : endAt;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 1;
  }
  const diffMs = Math.max(0, end.getTime() - start.getTime());
  return Math.max(1, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}
