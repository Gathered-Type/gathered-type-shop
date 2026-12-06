import { authorizeMarketingBooks, marketingBooks, marketingBookImage } from "@/server/marketing-books";
import { ShopError } from "@/server/auth";
import { rateLimit } from "@/server/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  try {
    authorizeMarketingBooks(request.headers.get("authorization"));
    await rateLimit("marketing-books", 240, 60);
    const params = new URL(request.url).searchParams;
    if (params.has("image")) return new Response(new Uint8Array(await marketingBookImage(params)), {
      headers: { ...headers, "Content-Type": "image/jpeg" },
    });
    return Response.json(await marketingBooks(params), { headers });
  } catch (error) {
    const status = error instanceof ShopError ? error.status : 503;
    return Response.json({ error: status === 503 ? "Book catalog temporarily unavailable" : error instanceof ShopError ? error.message : "Request failed" }, { status, headers });
  }
}
