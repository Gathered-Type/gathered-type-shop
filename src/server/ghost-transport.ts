import { request } from "node:https";
import { isIP } from "node:net";

// Pin only the connection address. The configured Ghost hostname still controls
// Host, SNI and certificate verification; credentials never follow a redirect.
export async function ghostFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const ip = process.env.GHOST_ORIGIN_IP;
  if (!ip) return fetch(input, init);
  const url = new URL(
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
  );
  if (
    process.env.APP_ENV !== "production" ||
    !isIP(ip) ||
    url.protocol !== "https:" ||
    url.origin !== new URL(process.env.GHOST_URL!).origin
  )
    throw Error("Invalid private Ghost origin configuration");
  if (init?.body !== undefined && typeof init.body !== "string")
    throw Error("Ghost request body must be JSON");
  const headers = new Headers(init?.headers);
  if (typeof init?.body === "string") {
    headers.delete("transfer-encoding");
    headers.set("content-length", String(Buffer.byteLength(init.body)));
  }
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: init?.method || "GET",
        headers: Object.fromEntries(headers),
        signal: init?.signal ?? undefined,
        servername: url.hostname,
        rejectUnauthorized: true,
        family: isIP(ip),
        lookup: (_hostname, _options, callback) => callback(null, ip, isIP(ip)),
      },
      (response) => {
        let size = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1024 * 1024) {
            req.destroy(Error("Ghost response exceeds size limit"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () => {
          const headers = new Headers();
          for (const [key, value] of Object.entries(response.headers))
            if (value !== undefined)
              headers.set(key, Array.isArray(value) ? value.join(", ") : value);
          const status = response.statusCode || 502;
          resolve(
            new Response(
              [204, 205, 304].includes(status)
                ? null
                : new Uint8Array(Buffer.concat(chunks)),
              { status, headers },
            ),
          );
        });
      },
    );
    req.on("error", reject);
    if (init?.body) req.write(init.body);
    req.end();
  });
}
