import { SetPassword } from "@/components/staff-password";
export const metadata = {
  title: "Choose your password",
  robots: { index: false, follow: false },
};
export default function Page() {
  return <SetPassword />;
}
