import { NextResponse, type NextRequest } from "next/server";
import { getStorefrontLocale } from "@/server/storefront-localization";

export function proxy(request: NextRequest) {
  const code = request.nextUrl.pathname.split("/")[1];
  const headers = new Headers(request.headers);
  headers.delete("x-shop-storefront-language");
  if (code === "en" || code === "km" || getStorefrontLocale(code))
    headers.set("x-shop-storefront-language", code);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!api/|shop-api/|analytics-api/|_next/|brand/|fonts/|pos/|media/|legacy-media/).*)"],
};
