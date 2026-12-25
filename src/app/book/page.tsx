import { RemoteBookingFlow } from "@/components/RemoteBookingFlow";
import { PathContextualWarning } from "@/components/reality/ContextualWarning";
import { parsePatientLocale } from "@/lib/i18n/patient-access";
import { getVerificationProvider } from "@/lib/verification-provider";

export const dynamic = "force-dynamic";

export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const sp = await searchParams;
  let isDemoOtpMode = false;
  try {
    isDemoOtpMode = getVerificationProvider().isDemoStub;
  } catch {
    isDemoOtpMode = false;
  }
  return (
    <div className="space-y-3">
      <div className="mx-auto max-w-4xl px-4 pt-3">
        <PathContextualWarning pathname="/book" />
      </div>
      <RemoteBookingFlow
        initialLocale={parsePatientLocale(sp.lang)}
        isDemoOtpMode={isDemoOtpMode}
      />
    </div>
  );
}
