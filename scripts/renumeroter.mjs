/**
 * Renuméroter la version provisoire d'un lot (v0.610.5) : `pnpm renumeroter 0.612.0 0.613.0`.
 *
 * Quand la file attribue un autre numéro au moment de fusionner, ce script remplace l'ancien partout où un lot l'écrit :
 * package.json, src/lib/releases.ts (version: "…"), CHANGELOG.md (## […]) et les mentions « v0.612 » ou « v0.612.0 »
 * dans les fichiers de suivi. La version provisoire n'existe pas sur main, donc toutes ses mentions viennent du lot.
 * Ne touche ni aux migrations (numéro et `when` du journal se gèrent à part : `when` toujours croissant), ni au code.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const [from, to] = process.argv.slice(2);
const semver = /^\d+\.\d+\.\d+$/;
if (!semver.test(from ?? "") || !semver.test(to ?? "")) {
  console.error("Usage : pnpm renumeroter <ancienne> <nouvelle>   (ex. 0.612.0 0.613.0)");
  process.exit(2);
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// « v0.612.0 » et aussi « v0.612 » quand la version se termine par .0 (habitude des fichiers de suivi).
const short = (v) => (v.endsWith(".0") ? v.slice(0, -2) : null);
const mentions = [[`v${from}`, `v${to}`]];
if (short(from)) mentions.push([`v${short(from)}`, `v${short(to) ?? to}`]);

const FILES = {
  "package.json": [[`"version": "${from}"`, `"version": "${to}"`]],
  "src/lib/releases.ts": [[`version: "${from}"`, `version: "${to}"`]],
  "CHANGELOG.md": [[`## [${from}]`, `## [${to}]`], ...mentions],
};
for (const f of ["ROADMAP.md", "TASKS.md", "KNOWN_ISSUES.md", "DECISIONS.md", "docs/suivi/ALTAIR_PROGRESS.md"])
  FILES[f] = mentions;

let total = 0;
for (const [file, pairs] of Object.entries(FILES)) {
  if (!existsSync(file)) continue;
  let s = readFileSync(file, "utf8");
  let n = 0;
  for (const [a, b] of pairs) {
    // Ne pas transformer « v0.612.0 » en « v0.613.0.0 » : la forme courte ne remplace pas une forme longue.
    const re = new RegExp(`${esc(a)}(?![\\d.]*\\d)`, "g");
    s = s.replace(re, () => (n++, b));
  }
  if (n) {
    writeFileSync(file, s);
    console.log(`${file} : ${n} remplacement(s)`);
    total += n;
  }
}
if (!total) {
  console.error(`Aucune mention de ${from} trouvée.`);
  process.exit(1);
}
console.log(`Version ${from} → ${to}. Vérifier : pnpm exec vitest run tests/unit/releases.test.ts`);
