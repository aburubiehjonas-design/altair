/**
 * AltairPDF, « Word en PDF » (chantier 20, tour 84). Le LibreOffice du serveur n'écrit dans le PDF que les liens dont le texte
 * porte un style de caractère : Word en met un, Google Docs non, et tous ses liens devenaient du texte mort. Un style vide,
 * sans aucun effet à l'affichage, leur est donné ici. Règles pures.
 */
import { compteur, remplacerMotif, type Morceaux } from "@/lib/files/par-morceaux";

const STYLE = "AltairLien";
/** Mise en forme regardée au plus pour y chercher un style déjà posé. */
const LONGEST = 2_000;
/** Champs ouverts l'un dans l'autre, comme dans `dead-references.ts`. */
const MAX_DEPTH = 200;

/** Texte d'une partie du document, chaque lien sans style en recevant un. */
export function* styledLinks(xml: string): Morceaux<string> {
  if (!/<w:hyperlink\b|\bHYPERLINK\b/.test(xml)) return xml;
  let linked = false;
  const fields: { link: boolean; result: boolean }[] = [];
  return yield* remplacerMotif(
    xml,
    /<w:hyperlink\b[^<>]*>|<\/w:hyperlink>|<w:fldChar\b[^<>]*>|<w:instrText\b[^<>]*>[^<]*|<w:r(?:\s[^<>]*)?>(<w:rPr>|<w:rPr\/>)?/g,
    compteur(),
    (m) => {
      const [all, props] = m;
      if (all.startsWith("<w:hyperlink")) linked = !all.endsWith("/>");
      else if (all.startsWith("</")) linked = false;
      else if (all.startsWith("<w:fldChar")) {
        const kind = /\bw:fldCharType="(\w+)"/.exec(all)?.[1];
        if (kind === "begin" && fields.length < MAX_DEPTH) fields.push({ link: false, result: false });
        else if (kind === "separate" && fields.length) fields.at(-1)!.result = true;
        else if (kind === "end") fields.pop();
      } else if (all.startsWith("<w:instrText")) {
        const field = fields.at(-1);
        if (field && !field.result && /\bHYPERLINK\b/.test(all)) field.link = true;
      } else if (linked || fields.some((f) => f.link && f.result)) {
        if (!props) return `${all}<w:rPr><w:rStyle w:val="${STYLE}"/></w:rPr>`;
        if (props.endsWith("/>")) return `${all.slice(0, -props.length)}<w:rPr><w:rStyle w:val="${STYLE}"/></w:rPr>`;
        const look = xml.slice(m.index + all.length, m.index + all.length + LONGEST);
        const own = look.slice(0, look.indexOf("</w:rPr>") >>> 0);
        return own.includes("<w:rStyle") ? all : `${all}<w:rStyle w:val="${STYLE}"/>`;
      }
      return all;
    },
  );
}

/** Feuille de styles où ce style vide est déclaré ; null si elle ne se complète pas. */
export function withLinkStyle(styles: string): string | null {
  const end = styles.lastIndexOf("</w:styles>");
  if (end < 0) return null;
  const own = `<w:style w:type="character" w:customStyle="1" w:styleId="${STYLE}"><w:name w:val="Lien repris"/></w:style>`;
  return styles.slice(0, end) + own + styles.slice(end);
}
