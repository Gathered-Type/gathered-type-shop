import { localeForHost } from "@/server/storefront-urls";
import { headers } from "next/headers";
import { permanentRedirect, notFound } from "next/navigation";
import { pool } from "@/server/db";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}) {
  const { slug } = await params;
  const locale = localeForHost((await headers()).get("host"));
  const { rows } = await pool.query(
    "SELECT destination FROM shop.redirects WHERE locale=$1 AND lower(path)=lower($2)",
    [
      locale,
      `/product-category/${slug.map((s) => encodeURIComponent(decodeURIComponent(s))).join("/")}/`,
    ],
  );
  if (!rows[0]) notFound();
  permanentRedirect(rows[0].destination);
}
