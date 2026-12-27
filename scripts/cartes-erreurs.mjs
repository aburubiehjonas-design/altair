// Cartes du code pour lire les erreurs (v0.806) : après `ALTAIR_CARTES=1 pnpm build`, range chaque carte de .next/server et
// .next/static dans <dossier>/<même chemin>.map.gz, sans le texte du code source, et la retire de .next/static pour qu'elle
// ne soit jamais servie. Lues par src/lib/monitoring/pile.ts quand une erreur survient.
//
//   node scripts/cartes-erreurs.mjs <dossier>
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { CONSIGNE, decalerCarte } from "./compilation-rapide.mjs";

const sortie = process.argv[2];
if (!sortie) throw new Error("Dossier de sortie manquant");
const next = join(process.cwd(), ".next");

/** Sans `sourcesContent` : seules les positions servent. */
function alleger(carte) {
  delete carte.sourcesContent;
  for (const s of carte.sections ?? []) alleger(s.map);
  return carte;
}

let nombre = 0;
let octets = 0;
for (const racine of ["server", "static"]) {
  for (const f of readdirSync(join(next, racine), { recursive: true })) {
    if (!f.endsWith(".js")) continue;
    const js = join(next, racine, f);
    // Le nom de la carte n'est pas toujours celui du fichier (empreinte différente) : elle est rangée sous le nom du fichier.
    const code = readFileSync(js, "utf8");
    const nom = /\/\/# sourceMappingURL=([^\s]+\.map)\s*$/.exec(code.slice(-500))?.[1];
    const source = nom && join(dirname(js), decodeURIComponent(nom));
    if (!source || !existsSync(source)) continue;
    const carte = alleger(JSON.parse(readFileSync(source, "utf8")));
    // Consigne ajoutée en première ligne par compilation-rapide.mjs : la carte descend d'une ligne avec le code.
    const gz = gzipSync(JSON.stringify(code.startsWith(CONSIGNE) ? decalerCarte(carte) : carte));
    const cible = join(sortie, racine, `${f}.map.gz`);
    mkdirSync(dirname(cible), { recursive: true });
    writeFileSync(cible, gz);
    nombre++;
    octets += gz.length;
  }
}
// Aucune carte (code ou feuille de style) ne reste dans le dossier servi au navigateur.
for (const f of readdirSync(join(next, "static"), { recursive: true }))
  if (f.endsWith(".map")) rmSync(join(next, "static", f));
if (!nombre) throw new Error("Aucune carte trouvée : lancer la construction avec ALTAIR_CARTES=1");
console.log(`${nombre} cartes rangées dans ${sortie} (${(octets / 1e6).toFixed(1)} Mo)`);
