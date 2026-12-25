import { KioskFlow } from "@/components/KioskFlow";
import { parsePatientLocale } from "@/lib/i18n/patient-access";
import { PathContextualWarning } from "@/components/reality/ContextualWarning";

export const dynamic = "force-dynamic";

export default async function KioskPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const sp = await searchParams;
  return (
    <div className="space-y-3">
      <div className="mx-auto max-w-4xl px-4 pt-3">
        <PathContextualWarning pathname="/kiosk" />
      </div>
      <KioskFlow initialLocale={parsePatientLocale(sp.lang)} />
    </div>
  );
}
