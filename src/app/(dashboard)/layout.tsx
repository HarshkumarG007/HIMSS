import { redirect } from "next/navigation";
import { getCurrentUser, listUserFacilities } from "@/lib/auth";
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

  const facilities = await listUserFacilities(user.id);
  const activeFacility = facilities.find((f) => f.facilityId === user.facilityId);

  return (
    <DashboardAuthProvider
      user={{
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        doctorId: user.doctorId ?? null,
        organizationId: user.organizationId,
        facilityId: user.facilityId,
        facilityCode: activeFacility?.facilityCode,
        facilityName: activeFacility?.facilityName,
        facilityTimezone: activeFacility?.timezone,
        facilities,
      }}
    >
      <AppShell user={user} facilities={facilities}>
        {children}
      </AppShell>
    </DashboardAuthProvider>
  );
}
