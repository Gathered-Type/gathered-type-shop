import { StaffReceipt } from "@/components/staff-receipt";
export const metadata = {
  title: "Print receipt",
  robots: { index: false, follow: false },
};
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <StaffReceipt id={(await params).id} />;
}
