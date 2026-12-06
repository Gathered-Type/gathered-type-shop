import { Staff } from "@/components/staff";
export const metadata = {
  title: "Staff workspace",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <Staff />;
}
