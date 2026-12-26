import type { BedStatus } from "@/generated/prisma/client";

/**
 * Pure deterministic helpers for Slice 16B-3 & 16B-4:
 *  - Emergency transfer coordination constants (around 108/112, never replacing them)
 *  - Bed cleaning turnaround elapsed-time calculator
 *  - Proactive Action Board card builder (explicit source, timestamp, confidence, uncertainty, owner)
 */

export const EMERGENCY_COORDINATION_DISCLAIMER =
  "Pre-arrival handoff coordination ONLY — NEVER replaces India 108 / 112 emergency services, ambulance dispatch, or licensed hospital trauma protocols. Excludes MentalHealthNote records.";

export interface BedTurnaroundExisting {
  lastDirtyAt: Date | null;
  cleaningStartedAt: Date | null;
}

export function computeBedTurnaroundUpdate(
  prevStatus: BedStatus,
  nextStatus: Exclude<BedStatus, "OCCUPIED">,
  existing: BedTurnaroundExisting,
  now: Date = new Date()
): {
  lastDirtyAt?: Date;
  cleaningStartedAt?: Date | null;
  lastCleanedAt?: Date;
  lastTurnaroundMinutes?: number;
  elapsedMinutesComputed: number | null;
} {
  if (nextStatus === "CLEANING" && prevStatus !== "CLEANING") {
    return {
      lastDirtyAt: existing.lastDirtyAt ?? now,
      cleaningStartedAt: now,
      elapsedMinutesComputed: null,
    };
  }
  if (nextStatus === "AVAILABLE" && prevStatus === "CLEANING") {
    const startRef = existing.cleaningStartedAt ?? existing.lastDirtyAt;
    const elapsed = startRef
      ? Math.max(0, Math.round((now.getTime() - startRef.getTime()) / 60_000))
      : null;
    return {
      cleaningStartedAt: null,
      lastCleanedAt: now,
      ...(elapsed !== null ? { lastTurnaroundMinutes: elapsed } : {}),
      elapsedMinutesComputed: elapsed,
    };
  }
  return { elapsedMinutesComputed: null };
}

export interface ActionBoardItem {
  id: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  category:
    | "CLINICAL_SAFETY"
    | "BED_TURNAROUND"
    | "EMERGENCY_TRANSFER"
    | "CARE_CONTINUITY"
    | "PHARMACY_SUPPLY"
    | "DIAGNOSTICS";
  title: string;
  count: number;
  dataSource: string;
  observedAt: string;
  confidenceBand: "OBSERVED_LIVE" | "HEURISTIC_THRESHOLD";
  uncertaintyNote: string;
  recommendedHumanAction: string;
  ownerDepartment: string;
  drillDownHref: string;
}

export const ACTION_BOARD_DRILL_DOWNS: Record<ActionBoardItem["category"], string> = {
  CLINICAL_SAFETY: "/continuity",
  EMERGENCY_TRANSFER: "/operations",
  BED_TURNAROUND: "/wards",
  CARE_CONTINUITY: "/follow-ups",
  PHARMACY_SUPPLY: "/pharmacy",
  DIAGNOSTICS: "/lab",
};

export interface ActionBoardCountsInput {
  criticalOpenAlerts: number;
  warningOpenAlerts: number;
  bedsInCleaning: number;
  avgLastTurnaroundMin: number | null;
  activeTransfersUnacked: number;
  stalledReferrals24h: number;
  overdueFollowUps: number;
  lowStockBatches: number;
  pendingLabOrders: number;
  observedAt?: Date;
}

export function buildProactiveActionBoard(input: ActionBoardCountsInput): {
  items: ActionBoardItem[];
  totalActionable: number;
  zeroPhi: true;
  disclaimer: string;
} {
  const observedAt = (input.observedAt ?? new Date()).toISOString();
  const items: ActionBoardItem[] = [];

  if (input.criticalOpenAlerts > 0) {
    items.push({
      id: "act-crit-alerts",
      severity: "CRITICAL",
      category: "CLINICAL_SAFETY",
      title: "Unacknowledged Critical Clinical Alerts",
      count: input.criticalOpenAlerts,
      dataSource: "ClinicalAlert table (status IN OPEN, ESCALATED; severity=CRITICAL)",
      observedAt,
      confidenceBand: "OBSERVED_LIVE",
      uncertaintyNote: "Exact row count; does not assess clinical severity beyond logged alert rules.",
      recommendedHumanAction: "Assign clinician owner and review/acknowledge with >=5-char clinical note immediately.",
      ownerDepartment: "Medical / Nursing Safety Lead",
      drillDownHref: ACTION_BOARD_DRILL_DOWNS.CLINICAL_SAFETY,
    });
  }

  if (input.activeTransfersUnacked > 0) {
    items.push({
      id: "act-emerg-transfers",
      severity: "CRITICAL",
      category: "EMERGENCY_TRANSFER",
      title: "Emergency Transfers Awaiting Receiving Acknowledgement",
      count: input.activeTransfersUnacked,
      dataSource: "EmergencyTransfer table (status IN REQUESTED, IN_TRANSIT)",
      observedAt,
      confidenceBand: "OBSERVED_LIVE",
      uncertaintyNote: "Coordination log only; does not reflect live ambulance GPS or 108/112 dispatch status.",
      recommendedHumanAction: "Confirm receiving bed/specialist readiness and record transfer acknowledgement.",
      ownerDepartment: "Emergency / Casualty Desk",
      drillDownHref: ACTION_BOARD_DRILL_DOWNS.EMERGENCY_TRANSFER,
    });
  }

  if (input.bedsInCleaning > 0) {
    items.push({
      id: "act-bed-cleaning",
      severity: input.bedsInCleaning >= 5 ? "WARNING" : "INFO",
      category: "BED_TURNAROUND",
      title: "Beds Awaiting Cleaning Clearance",
      count: input.bedsInCleaning,
      dataSource: "Bed table (status=CLEANING) & lastTurnaroundMinutes history",
      observedAt,
      confidenceBand: "OBSERVED_LIVE",
      uncertaintyNote:
        input.avgLastTurnaroundMin !== null
          ? `Observed mean turnaround across recently cleaned beds: ${input.avgLastTurnaroundMin} min (sample-size dependent).`
          : "No completed CLEANING -> AVAILABLE turnaround timestamps recorded yet.",
      recommendedHumanAction: "Prioritize housekeeping turnover on high-demand wards before updating status to AVAILABLE.",
      ownerDepartment: "Housekeeping / Ward Operations",
      drillDownHref: ACTION_BOARD_DRILL_DOWNS.BED_TURNAROUND,
    });
  }

  if (input.stalledReferrals24h > 0) {
    items.push({
      id: "act-stalled-ref",
      severity: "WARNING",
      category: "CARE_CONTINUITY",
      title: "Open Care Referrals Pending >24 Hours",
      count: input.stalledReferrals24h,
      dataSource: "CareReferral table (status=OPEN, createdAt <= now - 24h)",
      observedAt,
      confidenceBand: "OBSERVED_LIVE",
      uncertaintyNote: "Reflects referral record age; offline follow-ups not logged in system will appear open.",
      recommendedHumanAction: "Contact receiving specialty unit to schedule or close with audited reason.",
      ownerDepartment: "Care Coordination / Reception",
      drillDownHref: ACTION_BOARD_DRILL_DOWNS.CARE_CONTINUITY,
    });
  }

  if (input.overdueFollowUps > 0) {
    items.push({
      id: "act-overdue-fu",
      severity: "WARNING",
      category: "CARE_CONTINUITY",
      title: "Overdue Patient Follow-Up Reminders",
      count: input.overdueFollowUps,
      dataSource: "FollowUpReminder table (status IN DUE, REMINDED_DEMO_NOOP; dueDate < now)",
      observedAt,
      confidenceBand: "OBSERVED_LIVE",
      uncertaintyNote: "Live SMS/WhatsApp reminders are disabled (DEMO_NOOP) in prototype mode.",
      recommendedHumanAction: "Review overdue list for manual desk outreach and mark booked/completed.",
      ownerDepartment: "OPD Follow-Up Desk",
      drillDownHref: ACTION_BOARD_DRILL_DOWNS.CARE_CONTINUITY,
    });
  }

  if (input.lowStockBatches > 0) {
    items.push({
      id: "act-low-stock",
      severity: "WARNING",
      category: "PHARMACY_SUPPLY",
      title: "Non-Recalled Pharmacy Batches at Low Stock (<=10 Units)",
      count: input.lowStockBatches,
      dataSource: "PharmacyBatch table (recallLocked=false, quantityOnHand <= 10)",
      observedAt,
      confidenceBand: "HEURISTIC_THRESHOLD",
      uncertaintyNote: "Fixed <=10-unit threshold does not account for drug-specific daily consumption rates; review days-of-cover forecast.",
      recommendedHumanAction: "Verify active stock and raise Purchase Order draft if reorder level is breached.",
      ownerDepartment: "Pharmacy & Stores",
      drillDownHref: ACTION_BOARD_DRILL_DOWNS.PHARMACY_SUPPLY,
    });
  }

  if (input.pendingLabOrders > 0) {
    items.push({
      id: "act-pending-lab",
      severity: input.pendingLabOrders >= 15 ? "WARNING" : "INFO",
      category: "DIAGNOSTICS",
      title: "Active Lab Orders Pending Verification",
      count: input.pendingLabOrders,
      dataSource: "LabOrder table (status IN ORDERED, COLLECTED, IN_PROCESS)",
      observedAt,
      confidenceBand: "OBSERVED_LIVE",
      uncertaintyNote: "Count includes routine and STAT orders; check /lab queue for priority stratification.",
      recommendedHumanAction: "Prioritize STAT/urgent accessions and verify resulting turnaround times.",
      ownerDepartment: "Laboratory (LIS)",
      drillDownHref: ACTION_BOARD_DRILL_DOWNS.DIAGNOSTICS,
    });
  }

  const order = { CRITICAL: 0, WARNING: 1, INFO: 2 };
  items.sort((a, b) => order[a.severity] - order[b.severity] || b.count - a.count);

  return {
    items,
    totalActionable: items.filter((i) => i.severity !== "INFO").length,
    zeroPhi: true,
    disclaimer:
      "Operational aggregates ONLY (zero patient identifiers). Recommendations require human departmental verification — no automated dispatch or bed/stock mutation occurs.",
  };
}
