import { cookies } from "next/headers";
import { resolveStaffLocale, staffLanguageCookie } from "@/staff-languages";
import { StaffLanguageProvider } from "@/staff-languages/provider";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const preference = (await cookies()).get(staffLanguageCookie)?.value;
  return (
    <StaffLanguageProvider initialLocale={resolveStaffLocale(preference)}>{children}</StaffLanguageProvider>
  );
}
