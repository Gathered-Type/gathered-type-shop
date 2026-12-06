// Original paperback scene. All shapes, lighting and artwork are drawn here.
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const size = 2000;
const id = "studio-paperback";
const root = new URL("../", import.meta.url);
const directory = new URL(`src/site-pack/assets/mockups/templates/${id}/`, root);
const [x, y] = [492, 461];
const [ux, uy] = [780, -152];
const [vx, vy] = [228, 1170];
const points = [
  [x, y],
  [x + ux, y + uy],
  [x + ux + vx, y + uy + vy],
  [x + vx, y + vy],
];
const [left, top, right, bottom] = [486, 303, 1506, 1637];
const polygon = points.map((p) => p.join(",")).join(" ");

function scene(cover) {
  const art =
    cover === "thumbnail"
      ? `<g transform="matrix(${ux / 780} ${uy / 780} ${vx / 1170} ${vy / 1170} ${x} ${y})">
          <rect width="780" height="1170" fill="#557879"/>
          <circle cx="388" cy="540" r="204" fill="none" stroke="#e6d8b9" stroke-width="19"/>
          <path d="M183 621 Q389 426 596 621 M183 667 Q389 472 596 667" fill="none" stroke="#e6d8b9" stroke-width="12"/>
          <path d="M288 838h196 M325 878h122" stroke="#e6d8b9" stroke-width="12"/>
        </g>`
      : `<polygon points="${polygon}" fill="${cover}"/>`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <defs>
      <linearGradient id="studio" x2="0%" y2="100%">
        <stop stop-color="#f5f3ef"/><stop offset="1" stop-color="#ded9d0"/>
      </linearGradient>
      <linearGradient id="paper" x2="100%" y2="100%">
        <stop stop-color="#bbb2a2"/><stop offset=".5" stop-color="#f0e7d5"/><stop offset="1" stop-color="#b0a799"/>
      </linearGradient>
    </defs>
    <rect width="${size}" height="${size}" fill="url(#studio)"/>
    ${[1, 2, 3, 4, 5, 6, 7, 8].map((step) => `<ellipse cx="1110" cy="1495" rx="${510 + step * 20}" ry="${82 + step * 13}" transform="rotate(-11 1110 1495)" fill="#4d463d" opacity="${(9 - step) / 280}"/>`).join("")}
    <path d="M1272 309l43 55 225 1168-787 155-33-56 780-152z" fill="#6f6960"/>
    <path d="M1272 309l42 47 224 1166-788 156-30-47 780-152z" fill="url(#paper)"/>
    <path d="M742 1670l787-155M734 1657l787-155M1512 1494l-226-1168M1521 1505l-227-1168" fill="none" stroke="#948a7b" stroke-opacity=".45" stroke-width="2"/>
    ${art}
  </svg>`);
}

await mkdir(directory, { recursive: true });
await sharp(scene("#000000"))
  .removeAlpha()
  .png()
  .toFile(fileURLToPath(new URL("base.png", directory)));
await sharp(scene("#ffffff"))
  .extract({ left, top, width: right - left, height: bottom - top })
  .removeAlpha()
  .png()
  .toFile(fileURLToPath(new URL("probe-1.png", directory)));
await writeFile(
  new URL("pack.json", directory),
  JSON.stringify(
    {
      id,
      size,
      region: [left, top, right, bottom],
      levels: [0, 1],
      base: "base.png",
      probes: ["probe-1.png"],
      slots: [
        {
          name: "front",
          aspect: 2 / 3,
          bounds: [492, 309, 1500, 1631],
          geometry: { kind: "homography", h: [ux, vx, x, uy, vy, y, 0, 0, 1] },
        },
      ],
      edge_px: 2,
    },
    null,
    2,
  ) + "\n",
);
await sharp(scene("thumbnail"))
  .resize(480, 480)
  .jpeg({ quality: 88 })
  .toFile(fileURLToPath(new URL(`src/site-pack/assets/public/book-mockups/${id}.jpg`, root)));
