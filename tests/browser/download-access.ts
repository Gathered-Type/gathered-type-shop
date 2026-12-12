import {
  expect,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { browserOrigin, mailpitOrigin } from "./shop-fixture";
const headers = { Origin: browserOrigin };
export async function confirmation(r: APIRequestContext, email: string) {
  await r.post("/shop-api/jobs", {
    headers: { ...headers, Authorization: "Bearer " + process.env.JOB_TOKEN },
    data: {},
  });
  let text = "";
  await expect
    .poll(
      async () => {
        const messages = await (
          await fetch(
            `${mailpitOrigin}/api/v1/search?query=` +
              encodeURIComponent("to:" + email),
          )
        ).json();
        if (!messages.messages?.length) return false;
        const message = await (
          await fetch(
            `${mailpitOrigin}/api/v1/message/` + messages.messages[0].ID,
          )
        ).json();
        text = message.Text;
        return text.includes("newsletter-preferences#confirm.");
      },
      { timeout: 15000 },
    )
    .toBe(true);
  return {
    confirm: text.match(/https?:\/\/[^\s]+#confirm\.[^\s]+/)![0],
    manage: text.match(/https?:\/\/[^\s]+#manage\.[^\s]+/)![0],
  };
}

/** Exercise the same subscription and browser cookie as a returning reader. */
export async function rememberDownloadSignup(target: Page | BrowserContext) {
  const email = "reader-" + crypto.randomUUID() + "@example.test";
  const r = target.request;
  expect(
    (
      await r.post("/shop-api/newsletter", {
        headers,
        data: { email, locale: "en", consent: true },
      })
    ).ok(),
  ).toBe(true);
  const { confirm } = await confirmation(r, email);
  expect(
    (
      await r.post("/shop-api/newsletter/confirm", {
        headers,
        data: { token: new URL(confirm).hash.slice(1) },
      })
    ).ok(),
  ).toBe(true);
}
