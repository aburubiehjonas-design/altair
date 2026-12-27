/**
 * Liens d'un document Office vers autre chose que lui-même (audit 360°, chantier 13, tour 9) : image ou texte à aller lire
 * dans un autre fichier ou sur un autre site au moment de l'ouverture. Ils sont retirés AVANT la conversion, en plus du
 * réglage de LibreOffice (office.ts) : la règle ne dépend pas de la version du moteur.
 * Les liens sur lesquels une personne clique (https, e-mail, téléphone) restent.
 *
 * Un document sans lien de ce genre n'est jamais réécrit. Règles pures.
 */
import { strFromU8, strToU8 } from "fflate";
import { compteur, type Morceaux, parMorceaux, remplacerMotif, zipParMorceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { PdfEngineError } from "./exec";
import { valeurDe } from "@/lib/format/dictionnaire";

/** Contenu décompressé lu ou réécrit au plus : un document plus gros est refusé plutôt que de remplir la mémoire. */
export const MAX_REWRITE_BYTES = 200 * 1024 * 1024;

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** Valeur d'un attribut telle que le lecteur XML la voit ; une entité inconnue rend null (contenu non vérifiable). */
function decoded(v: string): string | null {
  let unknown = false;
  const out = v.replace(/&(#x?[0-9a-f]{1,8}|\w{1,20});?/gi, (_m, e: string) => {
    if (e[0] !== "#") {
      const char = valeurDe(ENTITY, e);
      if (char === undefined) unknown = true;
      return char ?? "";
    }
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
  return unknown ? null : out.replace(/[\u0000-\u0020]+/g, "");
}

const CLICK = /^(https?|mailto|tel):/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** Lien que la conversion ne doit pas suivre. `click` : lien de texte ; `packaged` : « ../ » désigne l'intérieur du document. */
function leavesDocument(raw: string, opts: { click: boolean; packaged: boolean }): boolean {
  const v = decoded(raw);
  if (v === null) return true;
  if (opts.click && CLICK.test(v)) return false;
  if (/^data:/i.test(v)) return false;
  return SCHEME.test(v) || /^[/\\]{2}|^\\/.test(v) || (!opts.packaged && /^\/|^\.\.([/\\]|$)/.test(v));
}

/** Adresse sans effet, différente pour chaque lien (deux classeurs liés ne doivent pas se confondre). */
const inert = (n: number) => `lien-retire-${n}`;

/** `removed` : contenus qui manqueront dans le PDF ; `quiet` : liens sans effet sur la page (modèle du document, classeur lié). */
type Rewrite = { text: string; removed: number; quiet: number };

/** OpenDocument : attributs « href » des balises. Un « < » n'existe pas dans une valeur XML : la dernière balise ouverte est la bonne. */
export function* cleanOpenDocumentXml(xml: string): Morceaux<Rewrite> {
  let removed = 0;
  let quiet = 0;
  let tag = "";
  const text = yield* remplacerMotif(
    xml,
    /<([\w:.-]+)|(\bhref\s*=\s*)("[^"]*"|'[^']*')/g,
    compteur(),
    ([m, open, name, value]) => {
      if (open !== undefined) {
        tag = open;
        return m;
      }
      const click = /(^|:)a$/.test(tag);
      if (!leavesDocument(value!.slice(1, -1), { click, packaged: false })) return m;
      if (/(^|:)template$/.test(tag)) quiet++;
      else removed++;
      // Adresse vide : une adresse introuvable dans le document le ferait refuser en entier par LibreOffice.
      return `${name}""`;
    },
  );
  return { text, removed, quiet };
}

/** Word, Excel, PowerPoint : fichiers « .rels », seul endroit où une adresse extérieure est écrite. */
export function* cleanRelationships(xml: string, start = 0): Morceaux<Rewrite> {
  let removed = 0;
  let quiet = 0;
  const text = yield* remplacerMotif(xml, /(<(?:[\w.-]+:)?Relationship\b)([^<]*)/g, compteur(), ([m, open, rest]) => {
    const attrs = rest!;
    const of = (k: string) => new RegExp(`\\b${k}\\s*=\\s*("[^"]*"|'[^']*')`).exec(attrs)?.[1]?.slice(1, -1) ?? "";
    const target = of("Target");
    const type = decoded(of("Type")) ?? "";
    const click = /\/hyperlink$/.test(type);
    const outside = /^external$/i.test(decoded(of("TargetMode")) ?? "external");
    // Lien cliquable « #Feuille2!A1 » ou site : gardé. Tout le reste de l'extérieur est retiré.
    const internal = click && /^#/.test(decoded(target) ?? "");
    if (internal || !(leavesDocument(target, { click, packaged: true }) || (outside && !click))) return m;
    // Classeur lié : ses valeurs sont recopiées dans le fichier Excel. Modèle et lien cliquable : rien à voir sur la page.
    if (click || /\/(attachedTemplate|externalLinkPath)$/.test(type)) quiet++;
    else removed++;
    return open! + attrs.replace(/(\bTarget\s*=\s*)("[^"]*"|'[^']*')/, `$1"${inert(start + removed + quiet)}"`);
  });
  return { text, removed, quiet };
}

/** Page web : tout ce qu'un navigateur irait chercher seul (images, cadres, objets, feuilles de style). Les liens <a> restent. */
export function* cleanHtml(html: string): Morceaux<Rewrite> {
  let removed = 0;
  const cut = (by: string) => () => {
    removed++;
    return by;
  };
  const fatigue = compteur();
  let text = yield* remplacerMotif(html, /<(link|base)\b[^<>]*>?/gi, fatigue, cut(""));
  text = yield* remplacerMotif(text, /@import\b/gi, fatigue, cut("@retire"));
  text = yield* remplacerMotif(text, /\burl\(\s*(?!["']?\s*(?:data:|#))[^()]*\)?/gi, fatigue, cut("none"));
  text = yield* remplacerMotif(
    text,
    /\b(src|srcset|data|background|poster|codebase|classid|longdesc|xlink:href)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'<>]+)/gi,
    fatigue,
    ([m, name, , value]) => {
      if (/^["']?\s*(data:|#)/i.test(value!)) return m;
      removed++;
      return `${name}=""`;
    },
  );
  return { text, removed, quiet: 0 };
}

const TOO_BIG = "Ce document est trop lourd pour être converti en une fois : divisez-le.";

/** Le document sans ses liens extérieurs, et le nombre de contenus qui manqueront. `ext` : format réel (detectOffice). */
export const withoutExternalLinks = (ext: string, bytes: Uint8Array) => parMorceaux(selfContained(ext, bytes));

function* selfContained(ext: string, bytes: Uint8Array): Morceaux<{ bytes: Uint8Array; removed: number }> {
  if (ext === "html") {
    const r = yield* cleanHtml(new TextDecoder().decode(bytes));
    return r.removed ? { bytes: new TextEncoder().encode(r.text), removed: r.removed } : { bytes, removed: 0 };
  }
  const open = /^od[tsp]$/.test(ext);
  if (!open && !/^(doc|xls|ppt)[xm]$/.test(ext)) return { bytes, removed: 0 };
  // `__MACOSX` : doublons qu'ajoute un Mac en recompressant un document ; ils n'en font pas partie.
  const wanted = (name: string) =>
    !name.startsWith("__MACOSX/") && (open ? /\.(xml|rdf)$/i.test(name) : /\.rels$/i.test(name));
  const read = (keep: (name: string) => boolean) => {
    let total = 0;
    return openZip(bytes, {
      filter: (f) => {
        if (!keep(f.name)) return false;
        total += f.originalSize;
        if (total > MAX_REWRITE_BYTES) throw new PdfEngineError(TOO_BIG);
        return true;
      },
    });
  };
  let removed = 0;
  let done = 0;
  const changed = new Map<string, Uint8Array>();
  const parts = Object.entries(read(wanted));
  const manifest = parts.find(([name]) => name === "META-INF/manifest.xml")?.[1];
  if (open && manifest && Buffer.from(manifest).includes("<manifest:encryption-data"))
    throw new PdfEngineError(
      "Ce document est protégé par un mot de passe : retirez-le dans LibreOffice, puis renvoyez le fichier.",
    );
  for (const [name, data] of parts) {
    // Autre codage que l'UTF-8 : aucun logiciel courant n'en écrit, et les liens n'y seraient pas lisibles.
    const head = strFromU8(data.subarray(0, 200), true);
    if (head.includes("\0") || /encoding\s*=\s*["'](?!utf-?8|us-ascii)/i.test(head))
      throw new PdfEngineError("Ce document a un codage inhabituel : ouvrez-le et enregistrez-le à nouveau.");
    yield;
    const r = yield* open ? cleanOpenDocumentXml(strFromU8(data)) : cleanRelationships(strFromU8(data), done);
    if (!r.removed && !r.quiet) continue;
    removed += r.removed;
    done += r.removed + r.quiet;
    changed.set(name, strToU8(r.text));
  }
  if (!done) return { bytes, removed: 0 };
  // « mimetype » d'abord et sans compression : la règle d'OpenDocument.
  const all = read(() => true);
  for (const [name, data] of changed) all[name] = data;
  return { bytes: yield* zipParMorceaux(all, ["mimetype"]), removed };
}
