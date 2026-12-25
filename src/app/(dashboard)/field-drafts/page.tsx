import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { FieldDraftQueueWorkspace } from "@/components/FieldDraftQueueWorkspace";

export const dynamic = "force-dynamic";

export default async function FieldDraftsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "field_drafts:write")) redirect("/dashboard");
  return <FieldDraftQueueWorkspace />;
}
