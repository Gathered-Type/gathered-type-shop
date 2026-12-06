import { ShopError } from "./auth";
import { pool } from "./db";
// The visitor's network address. Cloudflare names it in cf-connecting-ip; the
// first X-Forwarded-For entry is whatever the client sent, so it comes last.
export function clientAddress(headers: Headers) {
  const address =
    headers.get("cf-connecting-ip") ||
    headers.get("x-real-ip") ||
    headers.get("x-forwarded-for")?.split(",")[0];
  return address?.trim().slice(0, 64) || "local";
}
// Counts attempts per key in a fixed window and refuses those over the limit.
export async function rateLimit(
  key: string,
  max: number,
  seconds: number,
  message = "Please wait before trying again",
  db: Pick<typeof pool, "query"> = pool,
) {
  const r = await db.query(
    "INSERT INTO shop.rate_limits(key,count,until) VALUES($1,1,now()+make_interval(secs=>$2::float8)) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN shop.rate_limits.until<now() THEN 1 ELSE shop.rate_limits.count+1 END,until=CASE WHEN shop.rate_limits.until<now() THEN now()+make_interval(secs=>$2::float8) ELSE shop.rate_limits.until END RETURNING count",
    [key, seconds],
  );
  if (r.rows[0].count > max) throw new ShopError(message, 429, "rate_limited");
}
