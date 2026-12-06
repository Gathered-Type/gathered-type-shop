import { collectAnalytics } from "@/server/analytics";
import { allowedShopOrigins } from "@/server/storefront-urls";
import { ShopError } from "@/server/auth";
import { z } from "zod";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    if (
      !allowedShopOrigins().includes(request.headers.get("origin") || "") ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      throw new ShopError("Origin not allowed", 403);
    if (!request.body) throw new ShopError("Body required");
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 32000) {
        await reader.cancel();
        throw new ShopError("Analytics batch too large", 413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    return Response.json(
      await collectAnalytics(
        JSON.parse(new TextDecoder().decode(bytes)),
        request.headers,
      ),
      { headers },
    );
  } catch (e) {
    const status =
      e instanceof ShopError
        ? e.status
        : e instanceof z.ZodError || e instanceof SyntaxError
          ? 400
          : 503;
    return Response.json(
      {
        error:
          status === 503
            ? "Analytics temporarily unavailable"
            : "Analytics request rejected",
      },
      { status, headers },
    );
  }
}
