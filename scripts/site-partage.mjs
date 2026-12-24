/**
 * Images de partage du site public (WhatsApp, Facebook, LinkedIn) : 1200 × 630, logo, une phrase et la capture du
 * téléphone, lisibles même en vignette. Les phrases sont dans `site-partage.json`. Le site doit tourner (police, logo) :
 *   B=http://localhost:3000 node scripts/site-partage.mjs
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const B = process.env.B ?? "http://localhost:3000";
const CARTES = JSON.parse(readFileSync(new URL("./site-partage.json", import.meta.url), "utf8"));

const STYLE = `
  * { margin: 0; box-sizing: border-box; }
  .c { position: relative; width: 1200px; height: 630px; overflow: hidden; color: #fff;
    background: radial-gradient(60% 90% at 12% 0%, #1b4488 0%, transparent 70%),
      radial-gradient(45% 70% at 100% 0%, #7a2636 0%, transparent 70%), #071634; }
  .g { position: absolute; left: 72px; top: 0; bottom: 0; width: 640px; display: flex; flex-direction: column;
    justify-content: center; gap: 44px; }
  .l { zoom: 2; background: none; }
  .l > span { color: #fff; }
  .g p { font: 800 68px/1.06 var(--font-inter, Inter), sans-serif; letter-spacing: -0.04em; text-wrap: balance; white-space: pre-line; }
  .g span { font: 600 28px/1 var(--font-inter, Inter), sans-serif; color: #c9d6ee; }
  .t { position: absolute; right: 84px; top: 56px; width: 330px; border: 10px solid #0b1020; border-radius: 48px;
    overflow: hidden; box-shadow: 0 30px 80px rgb(0 0 0 / 0.5); background: #fff; }
  .t img { display: block; width: 100%; }`;

const nav = await chromium.launch();
// 1 px d'écran = 1 px d'image : 1200 × 630, la taille annoncée dans `sitePageMeta`.
const page = await nav.newPage({ viewport: { width: 1200, height: 630 } });
// Sans les scripts du site, React ne remet pas la page d'origine à la place de la carte.
await page.route("**/*", (r) => (r.request().resourceType() === "script" ? r.abort() : r.continue()));
for (const [nom, c] of Object.entries(CARTES)) {
  await page.goto(`${B}/decouvrir`);
  await page.evaluate(
    async ({ titre, capture, style }) => {
      const logo = document.querySelector("header [data-wordmark]").parentElement.outerHTML;
      document.body.innerHTML = `<style>${style}</style><div class="c"><div class="g"><div class="l ink">${logo}</div><p></p><span>altair.paris</span></div><div class="t"><img src="/site/${capture}-m.webp"></div></div>`;
      document.querySelector(".g p").textContent = titre;
      await document.querySelector(".t img").decode();
      await document.fonts.ready;
    },
    { titre: c.titre, capture: c.capture ?? nom, style: STYLE },
  );
  await page.screenshot({ path: `public/site/${nom}-og.jpg`, type: "jpeg", quality: 84 });
}
await nav.close();
console.log(`${Object.keys(CARTES).length} images de partage refaites.`);
