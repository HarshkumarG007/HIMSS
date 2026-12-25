import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { ExtendedClinicalWorkspace } from "@/components/ExtendedClinicalWorkspace";

export const dynamic = "force-dynamic";

export default async function ExtendedClinicalPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "patients:read")) redirect("/dashboard");
  return (
    <ExtendedClinicalWorkspace
      canIcuWrite={hasPermission(user.role, "clinical:icu_write")}
      canSurveillance={hasPermission(user.role, "surveillance:manage")}
    />
  );
}
