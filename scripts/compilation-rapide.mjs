// Code préparé en arrière-plan (C10-102, audit vitesse) : à la fin de `next build`, chaque fichier JavaScript servi au
// navigateur reçoit en première ligne la consigne standard « //# allFunctionsCalledOnLoad » (Explicit JavaScript Compile
// Hints). Chrome, Edge et les applications Android compilent alors le fichier pendant son téléchargement, hors de l'écran,
// au lieu de compiler chaque fonction au premier appel en bloquant les gestes. Safari et Firefox y voient un commentaire.
//
// La consigne n'est lue que sur la première ligne : le code descend donc d'une ligne, et scripts/cartes-erreurs.mjs décale
// d'autant les cartes qui servent à lire les erreurs.
//
//   node scripts/compilation-rapide.mjs [dossier]     (par défaut .next/static)
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const CONSIGNE = "//# allFunctionsCalledOnLoad\n";

/** Rejouable : un fichier déjà marqué n'est pas touché. Rend le nombre de fichiers marqués par cet appel. */
export function marquer(dossier) {
  let nombre = 0;
  for (const f of readdirSync(dossier, { recursive: true })) {
    if (!f.endsWith(".js")) continue;
    const chemin = join(dossier, f);
    const code = readFileSync(chemin, "utf8");
    if (code.startsWith(CONSIGNE)) continue;
    writeFileSync(chemin, CONSIGNE + code);
    nombre++;
  }
  return nombre;
}

/** Carte d'un fichier marqué : tout descend d'une ligne. */
export function decalerCarte(carte) {
  if (carte.sections) for (const s of carte.sections) s.offset.line += 1;
  else carte.mappings = `;${carte.mappings}`;
  return carte;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const nombre = marquer(process.argv[2] ?? join(".next", "static"));
  console.log(`Compilation en arrière-plan : ${nombre} fichiers marqués`);
}
