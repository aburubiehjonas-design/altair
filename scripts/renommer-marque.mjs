#!/usr/bin/env node
// Changer le nom affiché d'ALTAIR (lot C « rachat », v0.672). Voir l'en-tête de src/lib/brand.ts.
//
//   pnpm marque:renommer NOUVEAU              liste les fichiers et le nombre de mentions, sans rien modifier
//   pnpm marque:renommer NOUVEAU --appliquer  remplace le mot « ALTAIR » / « ALTAÏR » par NOUVEAU
//
// Seul le mot entier en capitales change. Restent tels quels : identifiants techniques (`ALTAIR_ENV`, `altair_*`,
// `AltairApp/`, `data-altair`), marqueurs de fichiers chiffrés ou simulés (`ALTAIR-CHIFFRE-1:`, `ALTAIR-OCR:`…),
// historique (fiches `versions/`, CHANGELOG.md, archive des nouveautés, migrations), et l'adresse `altair.paris`
// (à changer dans src/lib/brand.ts une fois le nouveau domaine acheté).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const DOSSIERS = ["src/", "public/", "mobile/", "tests/", "scripts/", "loadtest/", "README.md"];
const EXCLUS = [
  /^src\/lib\/releases\/archive\.ts$/,
  /^versions\//,
  /^drizzle\//,
  /^mobile\/(lock|build)\//,
  /^scripts\/renommer-marque\.mjs$/,
  /^tests\/unit\/renommer-marque\.test\.ts$/,
];
const TEXTE = /\.(ts|tsx|mjs|cjs|js|json|webmanifest|md|svg|html|txt|xml|css|plist|gradle|properties)$/;

/** Le mot de marque, entier, sauf s'il ouvre un marqueur technique (`ALTAIR-CHIFFRE-1:`) ou une adresse (`ALTAIR.klencio.fr`). */
export const MOT = /(?<![\p{L}\p{N}_.])ALTA[IÏ]R(?![\p{L}\p{N}_]|-[A-Z0-9]|\.[a-z])/gu;

export function renommer(texte, nouveau) {
  let n = 0;
  const sortie = texte.replace(MOT, () => {
    n++;
    return nouveau;
  });
  return { texte: sortie, n };
}

export function concerne(fichier) {
  return (
    DOSSIERS.some((d) => fichier === d || fichier.startsWith(d)) &&
    TEXTE.test(fichier) &&
    !EXCLUS.some((e) => e.test(fichier))
  );
}

function main() {
  const [nouveau, ...reste] = process.argv.slice(2);
  if (!nouveau || !/^[\p{Lu}0-9][\p{L}0-9 .&-]{1,40}$/u.test(nouveau)) {
    console.error("Usage : pnpm marque:renommer NOUVEAU [--appliquer]  (nom en capitales, 2 à 41 caractères)");
    process.exit(1);
  }
  const appliquer = reste.includes("--appliquer");
  const fichiers = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(concerne);
  let total = 0;
  const touches = [];
  for (const f of fichiers) {
    const avant = readFileSync(f, "utf8");
    const { texte, n } = renommer(avant, nouveau);
    if (!n) continue;
    total += n;
    touches.push([f, n]);
    if (appliquer) writeFileSync(f, texte);
  }
  for (const [f, n] of touches.sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(5)}  ${f}`);
  console.log(
    `${total} mention(s) dans ${touches.length} fichier(s)${appliquer ? " remplacées" : " (rien modifié : ajouter --appliquer)"}.`,
  );
  if (appliquer)
    console.log("Ensuite : src/lib/brand.ts (nom, domaine), logos de BRAND_FILES, puis pnpm typecheck && pnpm test.");
}

if (import.meta.url === `file://${process.argv[1]}`) main();
