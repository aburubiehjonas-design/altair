import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { StackFrame } from "@sentry/core";

/**
 * Pile d'une erreur ramenée au code source (v0.818.1). Le code en ligne est compacté : « chunks/0-kl7.js:1:48211 » ne dit rien.
 * `scripts/cartes-erreurs.mjs` range les cartes de la construction dans `cartes-erreurs/` (jamais servies au navigateur) ;
 * elles sont lues ici, seulement quand une erreur survient. Sans carte, la position compactée est gardée telle quelle.
 */
const NOEUD =
  /^\s*at (?:async )?(?:(.+?) \()?((?:file|https?):\/\/[^\s)]+|\/[^\s)]+|[A-Za-z]:\\[^)]+|node:[^\s)]+):(\d+):(\d+)\)?$/;
const SAFARI_FIREFOX = /^\s*(?:(.*?)@)?((?:https?|file):\/\/\S+?):(\d+):(\d+)$/;
const MAX_LIGNES = 50;

type Ligne = { fonction?: string; fichier: string; ligne: number; colonne: number };

export function lirePile(stack: string | undefined): Ligne[] {
  const lignes: Ligne[] = [];
  for (const l of (stack ?? "").split("\n").slice(0, 100)) {
    if (l.length > 1_000) continue;
    const m = NOEUD.exec(l) ?? SAFARI_FIREFOX.exec(l);
    if (!m) continue;
    lignes.push({ fonction: m[1] || undefined, fichier: m[2]!, ligne: Number(m[3]), colonne: Number(m[4]) });
    if (lignes.length >= MAX_LIGNES) break;
  }
  return lignes;
}

/** Fichier construit, relatif à `.next/` (`server/chunks/x.js`, `static/chunks/y.js`), sinon null. */
export function fichierConstruit(fichier: string): string | null {
  const net = fichier.split(/[?#]/)[0]!;
  const m = /\/_next\/(static\/[\w./~-]+\.js)$/.exec(net) ?? /\/\.next\/(server\/.+\.js)$/.exec(net);
  if (!m) return null;
  const rel = decodeURIComponent(m[1]!);
  return rel.split("/").includes("..") ? null : rel;
}

/** `turbopack:///[project]/src/app/%28app%29/x.tsx` ou `../../../../src/x.ts` → `src/app/(app)/x.tsx`. */
export function fichierSource(origine: string): string {
  let f = origine;
  try {
    f = decodeURIComponent(origine);
  } catch {
    /* adresse mal formée : gardée telle quelle */
  }
  return f
    .replace(/^turbopack:\/\/\/(\[project\]\/)?/, "")
    .replace(/^(\.\.?\/)+/, "")
    .replace(/^.*\/node_modules\/(?=[^/])/, "node_modules/");
}

const dossier = () =>
  process.env.ALTAIR_CARTES_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "cartes-erreurs");
const cache = new Map<string, SourceMap | null>();
function carte(rel: string): SourceMap | null {
  const connue = cache.get(rel);
  if (connue !== undefined) return connue;
  let c: SourceMap | null = null;
  try {
    c = new SourceMap(JSON.parse(gunzipSync(readFileSync(path.join(dossier(), `${rel}.map.gz`))).toString("utf8")));
  } catch {
    /* pas de carte pour ce fichier (développement, morceau de Next.js) */
  }
  // Quelques cartes au plus en mémoire : une erreur touche peu de fichiers.
  if (cache.size >= 8) cache.delete(cache.keys().next().value!);
  cache.set(rel, c);
  return c;
}

/** Lignes au format de Sentry : la plus ancienne d'abord, fichier du dépôt, `in_app` pour le code d'ALTAIR. */
export function pileSentry(stack: string | undefined): StackFrame[] {
  return lirePile(stack)
    .map((l): StackFrame => {
      const rel = fichierConstruit(l.fichier);
      const origine = rel
        ? (carte(rel)?.findEntry(l.ligne - 1, l.colonne - 1) as
            { originalSource?: string; originalLine?: number; originalColumn?: number } | undefined)
        : undefined;
      const filename = origine?.originalSource ? fichierSource(origine.originalSource) : (rel ?? sansChemin(l.fichier));
      return {
        filename,
        function: l.fonction ?? "?",
        lineno: origine?.originalSource ? (origine.originalLine ?? 0) + 1 : l.ligne,
        colno: origine?.originalSource ? (origine.originalColumn ?? 0) + 1 : l.colonne,
        in_app: filename.startsWith("src/") || (!!rel && !origine?.originalSource),
      };
    })
    .reverse();
}

/** Chemin du serveur ou adresse du navigateur réduits au nom du fichier (une adresse peut porter un jeton). */
function sansChemin(f: string): string {
  if (f.startsWith("node:")) return f;
  const net = f.split(/[?#]/)[0]!.replaceAll("\\", "/");
  const paquet = net.lastIndexOf("/node_modules/");
  if (paquet >= 0) return net.slice(paquet + 1);
  const nom = net.slice(net.lastIndexOf("/") + 1);
  return /\.[cm]?[jt]sx?$/.test(nom) ? nom : "<page>";
}
