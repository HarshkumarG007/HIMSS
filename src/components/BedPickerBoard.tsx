"use client";

import { BedDouble, CheckCircle2, Lock, Sparkles, Wrench } from "lucide-react";
import { formatInr } from "@/lib/format";

export interface PickerBed {
  id: string;
  bedNumber: string;
  roomNumber: string;
  type: string;
  status: string;
  dailyRatePaise: number;
  admissions?: Array<{
    id: string;
    patient: { id: string; uhid: string; fullName: string };
  }>;
}

export interface PickerWard {
  id: string;
  name: string;
  beds: PickerBed[];
}

interface BedPickerBoardProps {
  wards: PickerWard[];
  selectedBedId: string;
  onSelectBed: (bedId: string) => void;
}

export function BedPickerBoard({
  wards,
  selectedBedId,
  onSelectBed,
}: BedPickerBoardProps) {
  if (wards.length === 0) {
    return (
      <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
        No wards configured yet.
      </p>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
      {wards.map((ward) => {
        const availableCount = ward.beds.filter(
          (b) => b.status === "AVAILABLE"
        ).length;

        return (
          <div key={ward.id} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                {ward.name}
              </h3>
              <span className="text-[11px] font-medium text-slate-500">
                {availableCount} of {ward.beds.length} available
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {ward.beds.map((bed) => {
                const isAvailable = bed.status === "AVAILABLE";
                const isSelected = selectedBedId === bed.id;
                const occupant = bed.admissions?.[0]?.patient;

                const statusReason = isAvailable
                  ? "Available"
                  : bed.status === "OCCUPIED"
                    ? occupant
                      ? `Occupied • ${occupant.uhid}`
                      : "Occupied"
                    : bed.status === "CLEANING"
                      ? "Cleaning"
                      : "Maintenance";

                const StatusIcon = isAvailable
                  ? isSelected
                    ? CheckCircle2
                    : BedDouble
                  : bed.status === "CLEANING"
                    ? Sparkles
                    : bed.status === "MAINTENANCE"
                      ? Wrench
                      : Lock;

                return (
                  <button
                    key={bed.id}
                    type="button"
                    disabled={!isAvailable}
                    aria-pressed={isAvailable ? isSelected : undefined}
                    aria-label={`Bed ${bed.bedNumber}, Room ${bed.roomNumber}, ${bed.type.replace(/_/g, " ")}, ${statusReason}, ${formatInr(bed.dailyRatePaise)} per day`}
                    onClick={() => isAvailable && onSelectBed(bed.id)}
                    className={`flex flex-col items-start rounded-lg border p-2.5 text-left transition ${
                      !isAvailable
                        ? "cursor-not-allowed border-slate-200 bg-slate-100/90 text-slate-500 opacity-85"
                        : isSelected
                          ? "border-teal-700 bg-teal-50 text-teal-950 ring-2 ring-teal-700"
                          : "border-slate-300 bg-white text-slate-800 hover:border-teal-500 hover:bg-teal-50/40"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold">
                        {bed.bedNumber}
                      </span>
                      <StatusIcon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected
                            ? "text-teal-700"
                            : isAvailable
                              ? "text-emerald-700"
                              : "text-slate-400"
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Room {bed.roomNumber} • {bed.type.replace(/_/g, " ")}
                    </p>
                    <p
                      className={`mt-1 text-[11px] font-medium ${
                        isAvailable ? "text-emerald-800" : "text-slate-600"
                      }`}
                    >
                      {statusReason} • {formatInr(bed.dailyRatePaise)}/day
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
