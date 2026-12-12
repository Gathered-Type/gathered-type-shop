import { notFound } from "next/navigation";
import { staffSectionForSlug } from "@/domain/staff-navigation";

type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props) {
  const section = staffSectionForSlug((await params).section);
  if (section === "Analytics") return { title: "Shop analytics" };
  return {};
}

export default async function Page({ params }: Props) {
  if (!staffSectionForSlug((await params).section)) notFound();
  return null;
}
