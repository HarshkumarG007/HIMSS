import { LiveTokenTracker } from "@/components/LiveTokenTracker";
import { parsePatientLocale } from "@/lib/i18n/patient-access";
import { PathContextualWarning } from "@/components/reality/ContextualWarning";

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
    <div className="space-y-3">
      <div className="mx-auto max-w-3xl px-4 pt-3">
        <PathContextualWarning pathname="/queue/public" />
      </div>
      <LiveTokenTracker
        code={code}
        initialLocale={parsePatientLocale(sp.lang)}
      />
    </div>
  );
}
