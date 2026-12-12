import { Staff } from "@/components/staff";

export const metadata = {
  title: "Staff workspace",
  robots: { index: false, follow: false },
};

export default function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {children}
      <Staff />
    </>
  );
}
