import { LiveTokenTracker } from "@/components/LiveTokenTracker";

export const dynamic = "force-dynamic";

export default async function PublicQueueTrackerPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <LiveTokenTracker code={code} />;
}
