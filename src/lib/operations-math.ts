/**
 * Pure Aggregation Helpers for Hospital Operations Intelligence (Slice 5).
 *
 * INVARIANTS:
 *  - Integer-paise math only for receivables aging (never floating-point rupees).
 *  - Zero-denominator safe (`null` or `0` rather than `NaN`/`Infinity`).
 */

export interface AgingBucketsPaise {
  current0To30Paise: number;
  days31To60Paise: number;
  days61To90Paise: number;
  over90DaysPaise: number;
  totalOutstandingPaise: number;
  openBillCount: number;
}

export function computeReceivablesAgingPaise(
  bills: ReadonlyArray<{ balancePaise: number; createdAt: Date }>,
  now: Date = new Date()
): AgingBucketsPaise {
  let current0To30Paise = 0;
  let days31To60Paise = 0;
  let days61To90Paise = 0;
  let over90DaysPaise = 0;
  let openBillCount = 0;

  const msPerDay = 86_400_000;
  for (const b of bills) {
    if (b.balancePaise <= 0) continue;
    openBillCount += 1;
    const ageDays = Math.max(0, Math.floor((now.getTime() - b.createdAt.getTime()) / msPerDay));
    if (ageDays <= 30) {
      current0To30Paise += b.balancePaise;
    } else if (ageDays <= 60) {
      days31To60Paise += b.balancePaise;
    } else if (ageDays <= 90) {
      days61To90Paise += b.balancePaise;
    } else {
      over90DaysPaise += b.balancePaise;
    }
  }

  return {
    current0To30Paise,
    days31To60Paise,
    days61To90Paise,
    over90DaysPaise,
    totalOutstandingPaise:
      current0To30Paise + days31To60Paise + days61To90Paise + over90DaysPaise,
    openBillCount,
  };
}

export interface WaitTimeStats {
  sampleCount: number;
  avgMinutes: number | null;
  p90Minutes: number | null;
}

export function computeWaitTimeStatsMinutes(
  pairs: ReadonlyArray<{ checkedInAt: Date | null; calledAt: Date | null }>
): WaitTimeStats {
  const waits: number[] = [];
  for (const p of pairs) {
    if (!p.checkedInAt || !p.calledAt) continue;
    const diffMin = (p.calledAt.getTime() - p.checkedInAt.getTime()) / 60_000;
    if (diffMin >= 0 && diffMin <= 24 * 60) {
      waits.push(diffMin);
    }
  }
  if (waits.length === 0) {
    return { sampleCount: 0, avgMinutes: null, p90Minutes: null };
  }
  waits.sort((a, b) => a - b);
  const avg = waits.reduce((acc, v) => acc + v, 0) / waits.length;
  const p90Idx = Math.min(waits.length - 1, Math.ceil(waits.length * 0.9) - 1);
  return {
    sampleCount: waits.length,
    avgMinutes: Math.round(avg * 10) / 10,
    p90Minutes: Math.round(waits[p90Idx] * 10) / 10,
  };
}

export function computeRatePct(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

export function computeAvgStayHours(
  stays: ReadonlyArray<{ admissionAt: Date; dischargeAt: Date }>
): number | null {
  const hours: number[] = [];
  for (const s of stays) {
    const h = (s.dischargeAt.getTime() - s.admissionAt.getTime()) / 3_600_000;
    if (h >= 0) hours.push(h);
  }
  if (hours.length === 0) return null;
  const avg = hours.reduce((acc, v) => acc + v, 0) / hours.length;
  return Math.round(avg * 10) / 10;
}

/**
 * OWASP-aligned CSV cell sanitizer preventing spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, `\t`, `\r`, optionally preceded by whitespace) with RFC 4180 quoting.
 */
export function neutralizeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  let text = value;
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export interface OperationsIntelligenceCsvInput {
  windowDays: number;
  generatedAt: string;
  waitTime: WaitTimeStats;
  appointments: {
    total: number;
    completed: number;
    cancelled: number;
    noShowTokens: number;
    completionRatePct: number | null;
    noShowRatePct: number | null;
  };
  beds: {
    occupiedBeds: number;
    totalBeds: number;
    occupancyRatePct: number | null;
  };
  avgLengthOfStayHours: number | null;
  receivablesAgingPaise: AgingBucketsPaise;
  stalledReferralsCount: number;
  doctorUtilization: ReadonlyArray<{
    doctorId: string;
    name: string;
    department: string;
    scheduledCount: number;
    completedCount: number;
    completionRatePct: number | null;
  }>;
}

/** Formats zero-PHI tenant operational aggregates as a formula-safe UTF-8 CSV. */
export function formatOperationsIntelligenceCsv(
  data: OperationsIntelligenceCsvInput
): string {
  const rows: Array<Array<string | number | null>> = [
    ["section", "metric", "value", "unit_or_notes"],
    ["meta", "disclaimer", "HospitalOS DEMO - zero-PHI synthetic aggregates; unvalidated for financial/clinical decisions", "REALITY-FIRST"],
    ["meta", "window_days", data.windowDays, "days"],
    ["meta", "generated_at", data.generatedAt, "ISO-8601"],
    ["wait_time", "sample_count", data.waitTime.sampleCount, "tokens"],
    ["wait_time", "avg_minutes", data.waitTime.avgMinutes, "minutes"],
    ["wait_time", "p90_minutes", data.waitTime.p90Minutes, "minutes"],
    ["appointments", "total", data.appointments.total, "count"],
    ["appointments", "completed", data.appointments.completed, "count"],
    ["appointments", "cancelled", data.appointments.cancelled, "count"],
    ["appointments", "no_show_tokens", data.appointments.noShowTokens, "count"],
    ["appointments", "completion_rate_pct", data.appointments.completionRatePct, "percent"],
    ["appointments", "no_show_rate_pct", data.appointments.noShowRatePct, "percent"],
    ["beds", "occupied", data.beds.occupiedBeds, "beds"],
    ["beds", "total", data.beds.totalBeds, "beds"],
    ["beds", "occupancy_rate_pct", data.beds.occupancyRatePct, "percent"],
    ["stays", "avg_length_of_stay_hours", data.avgLengthOfStayHours, "hours"],
    ["referrals", "stalled_over_24h", data.stalledReferralsCount, "count"],
    ["receivables_paise", "open_bill_count", data.receivablesAgingPaise.openBillCount, "bills"],
    ["receivables_paise", "current_0_30", data.receivablesAgingPaise.current0To30Paise, "paise"],
    ["receivables_paise", "days_31_60", data.receivablesAgingPaise.days31To60Paise, "paise"],
    ["receivables_paise", "days_61_90", data.receivablesAgingPaise.days61To90Paise, "paise"],
    ["receivables_paise", "over_90_days", data.receivablesAgingPaise.over90DaysPaise, "paise"],
    ["receivables_paise", "total_outstanding", data.receivablesAgingPaise.totalOutstandingPaise, "paise"],
  ];

  for (const d of data.doctorUtilization) {
    rows.push([
      "doctor_utilization",
      `${d.name} (${d.department})`,
      d.completionRatePct,
      `${d.completedCount}/${d.scheduledCount} completed`,
    ]);
  }

  return `${rows.map((row) => row.map((cell) => neutralizeCsvCell(cell)).join(",")).join("\r\n")}\r\n`;
}
