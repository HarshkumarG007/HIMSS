"use client";

import { useCallback, useEffect, useState } from "react";
import { BedDouble, Plus, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { formatInr } from "@/lib/format";
import { rupeesToPaise } from "@/lib/money";
import { StatusBadge } from "@/components/StatusBadge";
import { SkeletonTable } from "@/components/LoadingSkeleton";

interface BedItem {
  id: string;
  roomNumber: string;
  bedNumber: string;
  type: "GENERAL" | "SEMI_PRIVATE" | "PRIVATE" | "ICU";
  status: "AVAILABLE" | "OCCUPIED" | "CLEANING" | "MAINTENANCE";
  dailyRatePaise: number;
  admissions: Array<{
    id: string;
    patient: { id: string; uhid: string; fullName: string };
  }>;
}

interface WardRecord {
  id: string;
  name: string;
  type: "GENERAL" | "SEMI_PRIVATE" | "PRIVATE" | "ICU" | "EMERGENCY";
  description: string | null;
  dailyRatePaise: number;
  beds: BedItem[];
}

export default function WardsPage() {
  const [wards, setWards] = useState<WardRecord[]>([]);
  const [role, setRole] = useState("RECEPTION");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Add Ward form (Admin)
  const [wardName, setWardName] = useState("");
  const [wardType, setWardType] = useState<WardRecord["type"]>("GENERAL");
  const [wardRate, setWardRate] = useState("2000");

  // Add Bed form (Admin)
  const [bedWardId, setBedWardId] = useState("");
  const [roomNumber, setRoomNumber] = useState("");
  const [bedNumber, setBedNumber] = useState("");
  const [bedType, setBedType] = useState<BedItem["type"]>("GENERAL");
  const [bedRate, setBedRate] = useState("2000");

  useEffect(() => {
    apiFetch<{ user: { role: string } }>("/api/auth/me")
      .then((d) => setRole(d.user.role))
      .catch(() => {});
  }, []);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<{ wards: WardRecord[] }>("/api/wards")
      .then((data) => {
        if (!active) return;
        setWards(data.wards);
        if (data.wards.length > 0) {
          setBedWardId((prev) => prev || data.wards[0].id);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load wards");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshTick]);

  const reloadWards = useCallback(() => setRefreshTick((n) => n + 1), []);

  async function handleAddWard(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiFetch("/api/wards", {
        method: "POST",
        body: JSON.stringify({
          name: wardName,
          type: wardType,
          dailyRatePaise: rupeesToPaise(wardRate.trim() || "0"),
        }),
      });
      setWardName("");
      setSuccess("Ward created.");
      reloadWards();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create ward");
    }
  }

  async function handleAddBed(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    try {
      await apiFetch("/api/beds", {
        method: "POST",
        body: JSON.stringify({
          wardId: bedWardId,
          roomNumber,
          bedNumber,
          type: bedType,
          dailyRatePaise: rupeesToPaise(bedRate.trim() || "0"),
        }),
      });
      setRoomNumber("");
      setBedNumber("");
      setSuccess("Bed added as AVAILABLE.");
      reloadWards();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add bed");
    }
  }

  async function handleChangeBedStatus(
    bedId: string,
    status: "AVAILABLE" | "CLEANING" | "MAINTENANCE"
  ) {
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/beds/${bedId}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setSuccess(`Bed status updated to ${status}.`);
      reloadWards();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update bed status");
    }
  }

  const isAdmin = role === "ADMIN";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <BedDouble className="h-6 w-6 text-teal-700" />
          <span>Wards, Rooms &amp; Bed Allocation Board</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Real-time bed availability. Occupied beds are locked to active admissions until discharge.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {isAdmin && (
        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleAddWard}
            className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3"
          >
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 sm:col-span-3">
              <Plus className="h-4 w-4 text-teal-700" />
              <span>Add Ward (Admin)</span>
            </h2>
            <input
              aria-label="Ward name"
              required
              placeholder="Ward name"
              value={wardName}
              onChange={(e) => setWardName(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              aria-label="Ward type"
              value={wardType}
              onChange={(e) => setWardType(e.target.value as WardRecord["type"])}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="GENERAL">GENERAL</option>
              <option value="SEMI_PRIVATE">SEMI PRIVATE</option>
              <option value="PRIVATE">PRIVATE</option>
              <option value="ICU">ICU</option>
              <option value="EMERGENCY">EMERGENCY</option>
            </select>
            <div className="flex gap-2">
              <input
                aria-label="Ward daily rate in INR"
                type="number"
                min={0}
                required
                placeholder="₹/day"
                value={wardRate}
                onChange={(e) => setWardRate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800"
              >
                Add
              </button>
            </div>
          </form>

          <form
            onSubmit={handleAddBed}
            className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-5"
          >
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 sm:col-span-5">
              <Plus className="h-4 w-4 text-teal-700" />
              <span>Add Bed (Admin)</span>
            </h2>
            <select
              aria-label="Select ward for bed"
              required
              value={bedWardId}
              onChange={(e) => setBedWardId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs sm:col-span-2"
            >
              {wards.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
            <input
              aria-label="Room number"
              required
              placeholder="Room #"
              value={roomNumber}
              onChange={(e) => setRoomNumber(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            />
            <input
              aria-label="Bed number"
              required
              placeholder="Bed #"
              value={bedNumber}
              onChange={(e) => setBedNumber(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
            />
            <div className="flex gap-1.5">
              <select
                aria-label="Bed type"
                value={bedType}
                onChange={(e) => setBedType(e.target.value as BedItem["type"])}
                className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
              >
                <option value="GENERAL">GEN</option>
                <option value="SEMI_PRIVATE">SEMI</option>
                <option value="PRIVATE">PVT</option>
                <option value="ICU">ICU</option>
              </select>
              <input
                aria-label="Bed daily rate in INR"
                type="number"
                min={0}
                required
                value={bedRate}
                onChange={(e) => setBedRate(e.target.value)}
                className="w-20 rounded-lg border border-slate-300 px-2 py-2 text-xs"
                title="Daily rate (INR)"
              />
              <button
                type="submit"
                className="shrink-0 rounded-lg bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800"
              >
                Add
              </button>
            </div>
          </form>
        </div>
      )}

      {loading ? (
        <SkeletonTable rows={5} label="Loading wards and beds..." />
      ) : (
        <div className="space-y-6">
          {wards.map((ward) => (
            <section
              key={ward.id}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {ward.name}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {ward.type.replace(/_/g, " ")} • Base rate{" "}
                    {formatInr(ward.dailyRatePaise)}/day
                  </p>
                </div>
                <span className="text-xs font-medium text-slate-600">
                  {ward.beds.filter((b) => b.status === "AVAILABLE").length} of{" "}
                  {ward.beds.length} available
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {ward.beds.map((bed) => {
                  const occupant = bed.admissions[0]?.patient;
                  return (
                    <div
                      key={bed.id}
                      className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900">
                            {bed.bedNumber}
                          </span>
                          <StatusBadge status={bed.status} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          Room {bed.roomNumber} • {formatInr(bed.dailyRatePaise)}
                          /day
                        </p>
                        {occupant && (
                          <p className="mt-2 rounded bg-blue-50 px-2 py-1 text-xs font-medium text-blue-800">
                            {occupant.fullName} ({occupant.uhid})
                          </p>
                        )}
                      </div>

                      {bed.status !== "OCCUPIED" ? (
                        isAdmin ? (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {(["AVAILABLE", "CLEANING", "MAINTENANCE"] as const).map(
                              (st) => (
                                <button
                                  key={st}
                                  type="button"
                                  disabled={bed.status === st}
                                  onClick={() =>
                                    void handleChangeBedStatus(bed.id, st)
                                  }
                                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                                    bed.status === st
                                      ? "bg-slate-200 text-slate-500"
                                      : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                                  }`}
                                >
                                  {st}
                                </button>
                              )
                            )}
                          </div>
                        ) : (
                          <p className="mt-3 text-[11px] text-slate-500">
                            {bed.status === "AVAILABLE"
                              ? "Ready for admission allocation"
                              : "Status managed by Admin"}
                          </p>
                        )
                      ) : (
                        <p className="mt-3 text-[11px] text-slate-500">
                          Released automatically upon discharge
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
