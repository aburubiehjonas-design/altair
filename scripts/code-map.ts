/**
 * Produit la carte du code (`code-map.json`) lue par Admin ALTAIR › Développeurs (v0.485).
 * Usage : `pnpm code:map [fichier]` (par défaut ./code-map.json). Lancé dans le Dockerfile après `pnpm build`.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildCodeMap } from "../src/lib/platform/code-map-build";
import { CODE_MAP_FILE } from "../src/lib/platform/code-map";

const out = resolve(process.argv[2] ?? CODE_MAP_FILE);
const map = buildCodeMap(process.cwd());
writeFileSync(out, `${JSON.stringify(map)}\n`);
console.log(
  `Carte du code v${map.version} : ${map.measures.sourceFiles} fichiers, ${map.measures.sourceLines} lignes → ${out}`,
);
