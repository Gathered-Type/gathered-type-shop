import { receiveMauticWebhook } from "@/server/marketing";
import { ShopError } from "@/server/auth";
import { z } from "zod";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const headers = { "Cache-Control": "no-store" };
  try {
    if (!request.body) throw new ShopError("Body required");
    const reader = request.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512000) {
        await reader.cancel();
        throw new ShopError("Webhook too large", 413);
      }
      chunks.push(value);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    return Response.json(
      await receiveMauticWebhook(raw, request.headers.get("webhook-signature")),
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
            ? "Marketing webhook temporarily unavailable"
            : "Marketing webhook rejected",
      },
      { status, headers },
    );
  }
}
