import { WaitingRoomDisplay } from "@/components/WaitingRoomDisplay";
import { parsePatientLocale } from "@/lib/i18n/patient-access";
import { PathContextualWarning } from "@/components/reality/ContextualWarning";

export const dynamic = "force-dynamic";

export default async function FacilityDisplayPage({
  params,
  searchParams,
}: {
  params: Promise<{ facilityCode: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const { facilityCode } = await params;
  const sp = await searchParams;
  return (
    <div className="space-y-2">
      <div className="mx-auto max-w-6xl px-4 pt-3">
        <PathContextualWarning pathname="/display/public" />
      </div>
      <WaitingRoomDisplay
        facilityCode={facilityCode}
        initialLocale={parsePatientLocale(sp.lang)}
      />
    </div>
  );
}
