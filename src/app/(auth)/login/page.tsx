import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getSafePostLoginPath } from "@/lib/redirect";
import { LoginForm } from "@/components/LoginForm";
import { PathContextualWarning } from "@/components/reality/ContextualWarning";

export const dynamic = "force-dynamic";

function buildDemoAccounts() {
  const adminPassword = process.env.DEMO_ADMIN_PASSWORD ?? "";
  const receptionPassword = process.env.DEMO_RECEPTION_PASSWORD ?? "";
  const doctorPassword = process.env.DEMO_DOCTOR_PASSWORD ?? "";
  const items = [
    {
      label: "Admin",
      email: "admin@hims.demo",
      password: adminPassword,
      note: "Full access, users & discharge override",
    },
    {
      label: "Reception",
      email: "reception@hims.demo",
      password: receptionPassword,
      note: "Patients, OPD, IPD, beds, billing",
    },
    {
      label: "Doctor",
      email: "dr.sharma@hims.demo",
      password: doctorPassword,
      note: "Assigned OPD & consultations",
    },
  ];
  return items.filter((item) => item.password.length > 0);
}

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
      className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 px-4 py-8"
    >
      <div className="w-full max-w-md">
        <PathContextualWarning pathname="/login" />
      </div>
      <Suspense fallback={<div className="text-sm text-slate-600">Loading...</div>}>
        <LoginForm
          demoLoginEnabled={demoLoginEnabled}
          demoAccounts={demoLoginEnabled ? buildDemoAccounts() : []}
        />
      </Suspense>
    </main>
  );
}
