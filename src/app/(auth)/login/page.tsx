import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getSafePostLoginPath } from "@/lib/redirect";
import { LoginForm } from "@/components/LoginForm";

const DEMO_ACCOUNTS = [
  {
    label: "Admin",
    email: "admin@hims.demo",
    password: "Admin@1234",
    note: "Full access, users & discharge override",
  },
  {
    label: "Reception",
    email: "reception@hims.demo",
    password: "Reception@1234",
    note: "Patients, OPD, IPD, beds, billing",
  },
  {
    label: "Doctor",
    email: "dr.sharma@hims.demo",
    password: "Doctor@1234",
    note: "Assigned OPD & consultations",
  },
] as const;

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reauth?: string }>;
}) {
  const params = await searchParams;
  if (params.reauth !== "1") {
    const user = await getCurrentUser();
    if (user) {
      redirect(getSafePostLoginPath(params.next));
    }
  }

  // Disabled by default: dynamic env key lookup prevents build-time bundler inlining under Turbopack/webpack.
  const demoFlagKey = "NEXT_PUBLIC_ENABLE_DEMO_LOGIN";
  const demoLoginEnabled = process.env[demoFlagKey] === "true";

  return (
    <main
      id="main-content"
      className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8"
    >
      <Suspense fallback={<div className="text-sm text-slate-600">Loading...</div>}>
        <LoginForm
          demoLoginEnabled={demoLoginEnabled}
          demoAccounts={demoLoginEnabled ? [...DEMO_ACCOUNTS] : []}
        />
      </Suspense>
    </main>
  );
}
