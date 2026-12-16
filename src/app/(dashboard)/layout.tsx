import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { DashboardAuthProvider } from "@/components/DashboardAuthProvider";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login?reauth=1");
  }

  return (
    <DashboardAuthProvider
      user={{
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        doctorId: user.doctorId ?? null,
      }}
    >
      <AppShell user={user}>{children}</AppShell>
    </DashboardAuthProvider>
  );
}
