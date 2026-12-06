import { localeForHost } from "@/server/storefront-urls";
import { headers } from "next/headers";
import { permanentRedirect, notFound } from "next/navigation";
import { pool } from "@/server/db";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const locale = localeForHost((await headers()).get("host"));
  const encoded = encodeURIComponent(decodeURIComponent(slug));
  const { rows } = await pool.query(
    "SELECT destination FROM shop.redirects WHERE locale=$1 AND (path=$2 OR path=$3 OR path=$4)",
    [
      locale,
      `/product/${slug}/`,
      `/product/${encoded}/`,
      `/product/${encoded.toLowerCase()}/`,
    ],
  );
  if (!rows[0]) notFound();
  permanentRedirect(rows[0].destination);
}
