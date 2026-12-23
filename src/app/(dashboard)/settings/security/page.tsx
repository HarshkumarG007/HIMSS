import { requireAuth } from "@/lib/auth";
import { MfaSettingsCard } from "@/components/MfaSettingsCard";

export const dynamic = "force-dynamic";

export default async function SecuritySettingsPage() {
  await requireAuth();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Account Security</h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage two-factor authentication (TOTP) and single-use recovery codes for your account.
        </p>
      </div>
      <MfaSettingsCard />
    </div>
  );
}
