/**
 * Dessine en `.webp` (256 px) les illustrations de `public/produits/*.svg`, avec le Chromium de Playwright.
 *
 * Un dessin SVG est relu et construit par le téléphone à chaque page, sur le fil qui répond aux gestes : 3 à 5 ms chacun
 * (13 à 20 ms sur un téléphone modeste), soit une demi-seconde pour une page de 30 plats. Une image `.webp` est décodée à côté.
 * Le `.svg` reste la source. Après l'ajout d'une illustration : `node scripts/icones-webp.mjs`.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const DIR = "public/produits";
const SIZE = 256;

const browser = await chromium.launch();
const page = await browser.newPage();
let count = 0;
for (const file of readdirSync(DIR).filter((f) => f.endsWith(".svg"))) {
  const drawing = readFileSync(`${DIR}/${file}`).toString("base64");
  const url = await page.evaluate(
    async ([data, size]) => {
      const img = new Image();
      img.src = `data:image/svg+xml;base64,${data}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      canvas.getContext("2d").drawImage(img, 0, 0, size, size);
      return canvas.toDataURL("image/webp", 0.85);
    },
    [drawing, SIZE],
  );
  writeFileSync(`${DIR}/${file.replace(/\.svg$/, ".webp")}`, Buffer.from(url.split(",")[1], "base64"));
  count++;
}
await browser.close();
console.log(`${count} illustrations dessinées.`);
