// Budget de poids des écrans (audit performance extrême, v0.646) : après `pnpm build`, JavaScript chargé à l'ouverture de
// chaque écran (fichiers communs + ceux de ses mises en page et de la page), compressé gzip comme sur le réseau, et CSS.
// Un écran qui dépasse son budget bloque la CI : alléger (import à la demande, code serveur hors du navigateur) ou, si le
// poids est justifié, relever le budget ici avec la raison.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";

const KO = 1024;
/** Plafond par écran (Ko gzip). Le plus lourd mesuré à la v0.646 : 246 Ko (carte d'avis), médiane 180 Ko. */
const BUDGET_JS = 260 * KO;
const BUDGET_MEDIAN_JS = 190 * KO;
/** 40 Ko jusqu’à la v0.1151. La feuille commune en fait 36,8 ; seule la page IA.LTAIR (ciel animé, 2 Ko à elle) touchait la limite. */
const BUDGET_CSS = 41 * KO;

const next = join(process.cwd(), ".next");
const build = JSON.parse(readFileSync(join(next, "build-manifest.json"), "utf8"));
const gz = new Map();
const size = (f) => {
  if (!gz.has(f)) gz.set(f, gzipSync(readFileSync(join(next, f))).length);
  return gz.get(f);
};
const manifests = [];
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) walk(p);
    else if (e === "page_client-reference-manifest.js") manifests.push(p);
  }
};
walk(join(next, "server/app"));
if (!manifests.length) throw new Error("Aucun écran trouvé : lancer `pnpm build` d'abord.");

const rows = [];
for (const f of manifests) {
  const sandbox = {};
  runInNewContext(readFileSync(f, "utf8"), sandbox);
  for (const [route, m] of Object.entries(sandbox.__RSC_MANIFEST ?? {})) {
    const js = new Set(build.rootMainFiles);
    // Les écrans d'erreur ne se chargent qu'en cas d'erreur : hors du poids d'ouverture.
    for (const [seg, files] of Object.entries(m.entryJSFiles))
      if (!/\/(error|not-found|global-error)$/.test(seg)) for (const x of files) js.add(x);
    const css = new Set();
    for (const files of Object.values(m.entryCSSFiles))
      for (const x of files) css.add(typeof x === "string" ? x : x.path);
    rows.push({
      route,
      js: [...js].reduce((n, x) => n + size(x), 0),
      css: [...css].reduce((n, x) => n + size(x), 0),
    });
  }
}
rows.sort((a, b) => b.js - a.js);
const ko = (n) => `${Math.round(n / KO)} Ko`;
const median = rows[rows.length >> 1].js;
const over = rows.filter((r) => r.js > BUDGET_JS || r.css > BUDGET_CSS);
console.log(`${rows.length} écrans, JavaScript médian ${ko(median)} (budget ${ko(BUDGET_MEDIAN_JS)}), le plus lourd :`);
for (const r of rows.slice(0, 5)) console.log(`  ${ko(r.js).padStart(7)} JS ${ko(r.css).padStart(6)} CSS  ${r.route}`);
for (const r of over)
  console.error(
    `HORS BUDGET ${r.route} : ${ko(r.js)} JS (max ${ko(BUDGET_JS)}), ${ko(r.css)} CSS (max ${ko(BUDGET_CSS)})`,
  );
if (median > BUDGET_MEDIAN_JS) console.error(`HORS BUDGET médiane : ${ko(median)} (max ${ko(BUDGET_MEDIAN_JS)})`);
if (over.length || median > BUDGET_MEDIAN_JS) process.exit(1);
