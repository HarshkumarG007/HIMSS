import { KioskFlow } from "@/components/KioskFlow";

export const dynamic = "force-dynamic";

export default async function KioskPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string }>;
}) {
  const sp = await searchParams;
  return <KioskFlow initialLocale={sp.lang === "hi" ? "hi" : "en"} />;
}
