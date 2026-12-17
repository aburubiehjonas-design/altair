/**
 * Génère les icônes des applications installables par module (v0.224) à partir de l'emblème ALTAIR
 * (public/brand/altair-app-icon.svg) : la tuile prend la couleur du module, l'aigle reste blanc et la bande rouge
 * prend la teinte pâle du module. Sortie : public/brand/apps/<module>-icon-192.png, -icon-512.png,
 * -icon-maskable-512.png et -apple-touch-icon.png (fond plein, l'iPhone arrondit lui-même les coins).
 *
 * Usage : node scripts/generate-module-icons.mjs (sharp est fourni par Next.js). Couleurs : src/lib/pwa/module-apps.ts.
 */
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireFromNext = createRequire(createRequire(import.meta.url).resolve("next/package.json"));
const sharp = requireFromNext("sharp");

// Même liste que MODULE_APPS (src/lib/pwa/module-apps.ts) ; un test vérifie que chaque icône existe.
const APPS = [
  { code: "haccp", color: "#2c6e2f", soft: "#e2f0dc" },
  { code: "achats", color: "#a24a07", soft: "#fbe8d4" },
  { code: "planning", color: "#6438b5", soft: "#ece5f8" },
  { code: "pointeuse", color: "#0b6b63", soft: "#dcf1ec" },
  { code: "mon-planning", color: "#1d5fa6", soft: "#dfeaf7" },
];

const base = readFileSync(path.join(root, "public/brand/altair-app-icon.svg"), "utf8");
if (!base.includes('fill="#0C3974"') || !base.includes('fill="#DE3A3A"'))
  throw new Error("Emblème inattendu : couleurs #0C3974 / #DE3A3A introuvables");
const out = path.join(root, "public/brand/apps");
mkdirSync(out, { recursive: true });

for (const app of APPS) {
  const tile = base.replace('fill="#0C3974"', `fill="${app.color}"`).replace('fill="#DE3A3A"', `fill="${app.soft}"`);
  const svg = Buffer.from(tile);
  for (const size of [192, 512]) {
    await sharp(svg, { density: 300 })
      .resize(size, size)
      .png()
      .toFile(path.join(out, `${app.code}-icon-${size}.png`));
  }
  // Plein cadre : fond de la couleur du module, emblème réduit dans la zone sûre (80 % du diamètre).
  const full = async (size, scale, file) => {
    const inner = Math.round(size * scale);
    const emblem = await sharp(svg, { density: 300 }).resize(inner, inner).png().toBuffer();
    await sharp({ create: { width: size, height: size, channels: 4, background: app.color } })
      .composite([{ input: emblem, gravity: "center" }])
      .png()
      .toFile(path.join(out, file));
  };
  await full(512, 0.78, `${app.code}-icon-maskable-512.png`);
  await full(180, 0.92, `${app.code}-apple-touch-icon.png`);
  console.log(`icônes ${app.code} : ok`);
}
