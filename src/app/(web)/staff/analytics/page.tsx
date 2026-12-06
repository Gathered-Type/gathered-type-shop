import { Staff } from "@/components/staff";
export const metadata = {
  title: "Shop analytics",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <Staff initialTab="Analytics" />;
}
