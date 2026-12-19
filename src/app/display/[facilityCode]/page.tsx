import { WaitingRoomDisplay } from "@/components/WaitingRoomDisplay";

export const dynamic = "force-dynamic";

export default async function FacilityDisplayPage({
  params,
}: {
  params: Promise<{ facilityCode: string }>;
}) {
  const { facilityCode } = await params;
  return <WaitingRoomDisplay facilityCode={facilityCode} />;
}
