/**
 * Variantes réduites des captures du site public (audit du site vitrine SV-07, v0.586) : un téléphone télécharge une
 * capture de 640 px au lieu de 1 600 px. À relancer après l'ajout ou le remplacement d'une capture dans public/site/ :
 *   node scripts/site-variantes.mjs
 * Les largeurs doivent rester celles de `SHOT_WIDTHS` (src/lib/site/shots.ts) ; un test vérifie que chaque variante existe.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

// sharp vient avec Next.js (pas de dépendance en plus).
const fromNext = createRequire(createRequire(import.meta.url).resolve("next/package.json"));
const sharp = fromNext("sharp");

const DIR = "public/site";
// Ces images de partage sont dessinées par `scripts/site-partage.mjs` : ne pas les remplacer par un simple recadrage.
const DESSINEES = Object.keys(JSON.parse(readFileSync(new URL("./site-partage.json", import.meta.url), "utf8")));
const WIDTHS = { d: [640, 960, 1280], t: [480, 800], m: [280, 420] };

for (const f of readdirSync(DIR)) {
  const m = /^(.+)-(d|t|m)\.webp$/.exec(f);
  if (!m) continue;
  for (const w of WIDTHS[m[2]]) {
    const out = path.join(DIR, `${m[1]}-${m[2]}-${w}.webp`);
    await sharp(path.join(DIR, f)).resize({ width: w }).webp({ quality: 76 }).toFile(out);
  }
  // Image de partage (SV-22) : JPEG 1200 × 630, lu par tous les réseaux (certains ignorent le WebP).
  if (m[2] === "d" && !DESSINEES.includes(m[1])) {
    await sharp(path.join(DIR, f))
      .resize({ width: 1200, height: 630, fit: "cover", position: "top" })
      .jpeg({ quality: 80, mozjpeg: true })
      .toFile(path.join(DIR, `${m[1]}-og.jpg`));
  }
}
console.log("Variantes des captures du site : à jour.");
