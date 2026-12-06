import { defaultStorefrontLocale } from "@/server/storefront-localization";
import { shopOrigins } from "@/server/storefront-urls";
import { localeForHost } from "@/server/storefront-urls";
import { headers } from "next/headers";
import { redirect, permanentRedirect } from "next/navigation";
import { pool } from "@/server/db";
export const dynamic = "force-dynamic";
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const h = await headers(),
    locale = localeForHost(h.get("host")),
    q = await searchParams;
  if (typeof q.p === "string" && /^\d+$/.test(q.p)) {
    const { rows } = await pool.query("SELECT destination FROM shop.redirects WHERE locale=$1 AND path=$2", [
      locale,
      "/?p=" + q.p,
    ]);
    if (rows[0]) permanentRedirect(rows[0].destination);
  }
  const origins = shopOrigins();
  const host = h.get("host")?.toLowerCase();
  const configured = host === new URL(origins.app).host ? defaultStorefrontLocale() : undefined;
  redirect("/" + (configured || locale));
}
