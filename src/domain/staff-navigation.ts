import type { Role } from "./types";

export const staffSectionSlugs = {
  Dashboard: "",
  Analytics: "analytics",
  Orders: "orders",
  Customers: "customers",
  Sponsorship: "sponsorship",
  "Book Share": "book-share",
  Resellers: "resellers",
  Catalog: "catalog",
  "Add Book": "add-book",
  "Cash sessions": "cash-sessions",
  Reports: "reports",
  "Support reports": "support-reports",
  Audit: "activity-log",
  Pages: "pages",
  Staff: "staff",
  Settings: "settings",
  Reconciliation: "reconciliation",
} as const;

export type StaffSection = keyof typeof staffSectionSlugs;

export function staffSectionForSlug(slug: string) {
  return (Object.keys(staffSectionSlugs) as StaffSection[]).find(
    (section) => staffSectionSlugs[section] === slug,
  );
}

export function staffSectionHref(section: StaffSection) {
  const slug = staffSectionSlugs[section];
  return slug ? `/staff/${slug}` : "/staff";
}

export function staffSectionFromLocation(pathname: string, hash: string) {
  const slug = /^\/staff(?:\/([^/]+))?\/?$/.exec(pathname)?.[1] ?? "";
  const legacy = hash.slice(1).split("/")[0];
  // A hash names a section only on the legacy workspace URL.
  return (
    (slug === "" && staffSectionForSlug(legacy)) ||
    staffSectionForSlug(slug) ||
    "Dashboard"
  );
}

export function canAccessStaffSection(
  section: StaffSection,
  role: Role,
  tillManagementEnabled: boolean,
) {
  const manager = role === "admin" || role === "manager";
  switch (section) {
    case "Staff":
      return role === "admin";
    case "Cash sessions":
      return manager && tillManagementEnabled;
    case "Customers":
      return manager || role === "fulfillment";
    case "Analytics":
    case "Reports":
    case "Support reports":
    case "Audit":
      return manager || role === "reader";
    case "Settings":
    case "Pages":
    case "Add Book":
    case "Sponsorship":
    case "Reconciliation":
      return manager;
    default:
      return true;
  }
}
