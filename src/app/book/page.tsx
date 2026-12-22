import { RemoteBookingFlow } from "@/components/RemoteBookingFlow";

export const dynamic = "force-dynamic";

export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const sp = await searchParams;
  return <RemoteBookingFlow initialLocale={sp.lang === "hi" ? "hi" : "en"} />;
}
