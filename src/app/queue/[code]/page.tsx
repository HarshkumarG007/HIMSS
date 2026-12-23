import { LiveTokenTracker } from "@/components/LiveTokenTracker";

export const dynamic = "force-dynamic";

export default async function PublicQueueTrackerPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { code } = await params;
  const sp = await searchParams;
  return (
    <LiveTokenTracker
      code={code}
      initialLocale={sp.lang === "hi" ? "hi" : "en"}
    />
  );
}
