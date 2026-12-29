// Fichiers servis au navigateur, compressés d'avance (C10-152, vitesse en réseau faible) : à la fin de la construction, chaque
// fichier de code ou de style de .next/static reçoit un jumeau « .br » (Brotli au plus fort). Le serveur l'envoie tel quel aux
// navigateurs qui le lisent (scripts/cluster-server.cjs) : environ un sixième de moins à télécharger qu'en gzip, et plus rien
// à compresser pendant le service. À lancer en dernier : le jumeau doit contenir le fichier définitif.
//
//   node scripts/compresser-statique.mjs [dossier]     (par défaut .next/static)
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";

const compresser = promisify(brotliCompress);
const dossier = process.argv[2] ?? join(".next", "static");
/** En dessous, un paquet réseau suffit déjà. */
const MINIMUM = 1024;

const tous = readdirSync(dossier, { recursive: true });
// Un jumeau d'une construction précédente ne doit jamais rester à côté d'un fichier qui a changé.
for (const f of tous) if (f.endsWith(".br")) rmSync(join(dossier, f));

let nombre = 0;
let avant = 0;
let apres = 0;
await Promise.all(
  tous
    .filter((f) => /\.(js|css)$/.test(f))
    .map(async (f) => {
      const chemin = join(dossier, f);
      const contenu = readFileSync(chemin);
      if (contenu.length < MINIMUM) return;
      const petit = await compresser(contenu, {
        params: {
          [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
          [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
          [constants.BROTLI_PARAM_SIZE_HINT]: contenu.length,
        },
      });
      writeFileSync(`${chemin}.br`, petit);
      nombre++;
      avant += contenu.length;
      apres += petit.length;
    }),
);
const mo = (n) => `${(n / 1e6).toFixed(1)} Mo`;
console.log(`Fichiers compressés d'avance : ${nombre} (${mo(avant)} → ${mo(apres)})`);
