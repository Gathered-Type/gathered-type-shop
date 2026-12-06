import { ShopError } from "@/server/auth";
import {
  authorizeInsightsExport,
  exclusiveInsightsExport,
} from "@/server/insights-export";
import { rateLimit } from "@/server/rate-limit";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Read-only daily totals for the private reporting dashboard.
export async function GET(request: Request) {
  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const fail = (status: number, error: string) =>
    Response.json({ error }, { status, headers });
  try {
    // Authentication comes before any database access.
    authorizeInsightsExport(request.headers.get("authorization"));
    await rateLimit("insights-export", 30, 60);
    return Response.json(
      await exclusiveInsightsExport(new URL(request.url).searchParams),
      { headers },
    );
  } catch (error) {
    if (error instanceof ShopError) return fail(error.status, error.message);
    return fail(503, "Insights export temporarily unavailable");
  }
}
