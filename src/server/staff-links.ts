import brand from "@/server/installation.json";
import { shopOrigins } from "./storefront-urls";
import { emailMessage } from "./email-template";
// Invites and password resets open the workspace's own page; the token stays in
// the URL fragment, so it is never sent to the server in a page request.
export function setPasswordLink(token: string) {
  return `${shopOrigins().app}/staff/set-password#${token}`;
}
// The email Payload sends when a staff member asks to reset their password.
export function resetEmailHTML(name: string, token: string) {
  return emailMessage({
    category: "Staff account",
    title: "Reset your staff password",
    greeting: `Hello ${name || ""},`,
    paragraphs: [
      `Choose a new password for your ${brand.name.en} staff account. This link works for one hour.`,
      "If you did not ask for this, you can ignore this email.",
    ],
    action: { label: "Reset staff password", url: setPasswordLink(token) },
  }).html;
}
