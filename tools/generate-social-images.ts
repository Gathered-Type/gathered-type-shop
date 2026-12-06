/** Render previews of sharing cards for the selected pack. No catalog/customer data. */
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { prepareSite } from "./prepare-site.mjs";

const brand = prepareSite();
const card = brand.site.copy.socialCard;
const previews = ".local/social-images";
await mkdir(previews, { recursive: true });
const markup = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const background =
  Buffer.from(`<svg width="1200" height="630" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="sky" x2="1" y2="1"><stop stop-color="${card.top}"/><stop offset="1" stop-color="${card.bottom}"/></linearGradient>
  <radialGradient id="glow"><stop stop-color="${card.glow}" stop-opacity=".28"/><stop offset="1" stop-color="${card.glow}" stop-opacity="0"/></radialGradient></defs>
  <rect width="1200" height="630" fill="url(#sky)"/><ellipse cx="1150" cy="590" rx="650" ry="500" fill="url(#glow)"/>
  <rect y="620" width="1200" height="10" fill="${card.stripe}"/>
</svg>`);
const logo = await sharp(`public${brand.inverseLogo}`)
  .resize({ width: 245 })
  .png()
  .toBuffer();
for (const locale of ["en", "km"] as const) {
  const copy = brand.site.copy.headline[locale];
  const lineBreak = card.lineBreaks[locale];
  const heading = lineBreak ? copy.replace(lineBreak[0], lineBreak[1]) : copy;
  const headline = await sharp({
    text: {
      text: `<span foreground="#ffffff">${markup(heading)}</span>`,
      fontfile: `public/fonts/${locale === "en" ? "montserrat" : "khmer"}.ttf`,
      font: `${locale === "en" ? "Montserrat SemiBold" : "Noto Sans Khmer"} 64`,
      width: 1050,
      rgba: true,
      wrap: "word",
    },
  })
    .png()
    .toBuffer();
  const caption = await sharp({
    text: {
      text: `<span foreground="${card.caption}">${markup(brand.site.copy.description)}</span>`,
      fontfile: "public/fonts/montserrat.ttf",
      font: "Montserrat 24",
      rgba: true,
    },
  })
    .png()
    .toBuffer();
  await sharp(background)
    .composite([
      { input: logo, top: 50, left: 64 },
      { input: headline, top: 255, left: 64 },
      { input: caption, top: 535, left: 64 },
    ])
    .png()
    .toFile(join(previews, basename(brand.social[locale])));
}
