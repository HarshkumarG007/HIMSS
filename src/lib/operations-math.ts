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
