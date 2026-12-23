import { RemoteBookingFlow } from "@/components/RemoteBookingFlow";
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
    <RemoteBookingFlow
      initialLocale={sp.lang === "hi" ? "hi" : "en"}
      isDemoOtpMode={isDemoOtpMode}
    />
  );
}
