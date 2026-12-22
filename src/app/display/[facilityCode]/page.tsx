import { WaitingRoomDisplay } from "@/components/WaitingRoomDisplay";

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
    <WaitingRoomDisplay
      facilityCode={facilityCode}
      initialLocale={sp.lang === "hi" ? "hi" : "en"}
    />
  );
}
