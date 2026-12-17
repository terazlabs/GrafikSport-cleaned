import { redirect } from "next/navigation";

interface FacilityPageProps {
  readonly params: Promise<{ facilityId: string }>;
}

export default async function FacilityPage({ params }: FacilityPageProps) {
  const { facilityId } = await params;
  redirect(`/facilities/${facilityId}/schedule`);
}
