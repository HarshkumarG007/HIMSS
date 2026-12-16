"use client";

import { useCallback, useEffect, useState } from "react";
import { UserCog, Plus, AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { StatusBadge } from "@/components/StatusBadge";
import { ConfirmModal } from "@/components/ConfirmModal";
import { SkeletonTable } from "@/components/LoadingSkeleton";
import { formatDateTime } from "@/lib/format";

interface UserRecord {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "RECEPTION" | "DOCTOR";
  active: boolean;
  createdAt: string;
}

export default function UsersPage() {
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"ADMIN" | "RECEPTION" | "DOCTOR">("RECEPTION");
  const [submitting, setSubmitting] = useState(false);

  const [toggleTarget, setToggleTarget] = useState<UserRecord | null>(null);
  const [toggling, setToggling] = useState(false);

  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    apiFetch<{ users: UserRecord[] }>("/api/users")
      .then((data) => {
        if (active) setUsers(data.users);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load users");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshTick]);

  const reloadUsers = useCallback(() => setRefreshTick((n) => n + 1), []);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      await apiFetch("/api/users", {
        method: "POST",
        body: JSON.stringify({ name, email, password, role, active: true }),
      });
      setName("");
      setEmail("");
      setPassword("");
      setSuccess("User account created.");
      reloadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create user");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmToggleStatus() {
    if (!toggleTarget) return;
    setToggling(true);
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/users/${toggleTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !toggleTarget.active }),
      });
      setSuccess(
        `User ${toggleTarget.email} ${
          toggleTarget.active ? "deactivated" : "activated"
        }.`
      );
      setToggleTarget(null);
      reloadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
      setToggleTarget(null);
    } finally {
      setToggling(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <UserCog className="h-6 w-6 text-teal-700" />
          <span>User &amp; Role Management</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Admin-only management of staff accounts, roles, and active status.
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

      <div className="grid gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleCreateUser}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-1"
        >
          <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
            <Plus className="h-4 w-4 text-teal-700" />
            <span>Create Staff Account</span>
          </h2>

          <div>
            <label
              htmlFor="user-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Full Name
            </label>
            <input
              id="user-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rajesh Verma"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="user-email"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Email
            </label>
            <input
              id="user-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="staff@hims.demo"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="user-password"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Password (min 8 chars)
            </label>
            <input
              id="user-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="user-role"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Role
            </label>
            <select
              id="user-role"
              value={role}
              onChange={(e) =>
                setRole(e.target.value as "ADMIN" | "RECEPTION" | "DOCTOR")
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-teal-600"
            >
              <option value="RECEPTION">RECEPTION</option>
              <option value="DOCTOR">DOCTOR</option>
              <option value="ADMIN">ADMIN</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {submitting ? "Creating..." : "Create User"}
          </button>
        </form>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-2">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">
              Registered Users
            </h2>
          </div>

          {loading ? (
            <SkeletonTable rows={4} label="Loading users..." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">User</th>
                    <th scope="col" className="px-4 py-3 font-medium">Role</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="px-4 py-3 font-medium">Created</th>
                    <th scope="col" className="px-4 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{u.name}</p>
                        <p className="text-xs text-slate-500">{u.email}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={u.role} />
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={u.active ? "ACTIVE" : "INACTIVE"} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {formatDateTime(u.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setToggleTarget(u)}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {u.active ? "Deactivate" : "Activate"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={Boolean(toggleTarget)}
        title={
          toggleTarget?.active
            ? "Deactivate User Account?"
            : "Activate User Account?"
        }
        description={`Are you sure you want to ${
          toggleTarget?.active ? "deactivate" : "reactivate"
        } ${toggleTarget?.email}? Deactivated accounts lose API and portal access immediately.`}
        confirmLabel={toggleTarget?.active ? "Deactivate" : "Activate"}
        danger={Boolean(toggleTarget?.active)}
        loading={toggling}
        onConfirm={() => void confirmToggleStatus()}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}
