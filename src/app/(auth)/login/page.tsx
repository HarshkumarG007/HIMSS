import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getSafePostLoginPath } from "@/lib/redirect";
import { LoginForm } from "@/components/LoginForm";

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

  return (
    <main
      id="main-content"
      className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8"
    >
      <Suspense fallback={<div className="text-sm text-slate-600">Loading...</div>}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
