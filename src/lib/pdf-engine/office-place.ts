/**
 * Place exacte du texte dans les Word et PowerPoint écrits par LibreOffice depuis un PDF (tour 46).
 *
 * - Word « Même mise en page » : la place de chaque cadre est comptée depuis le bord de la page, mais annoncée depuis la marge
 *   (1 cm) : tout le document glissait d'un centimètre vers la droite et vers le bas.
 * - Helvetica, Times et Courier : LibreOffice pose le haut de la ligne avec les mesures de la police du PDF, puis l'écrit en
 *   Arial, Times New Roman ou Courier New, plus hautes : le texte descendait d'un cinquième de sa taille.
 */
import { createHash } from "node:crypto";
import { strFromU8, strToU8 } from "fflate";
import { balises } from "@/lib/files/balises";
import { type Morceaux, parMorceaux, zipParMorceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { plainXml } from "./parse";

const EMU = 12_700;

/** Écart de hauteur au-dessus de la ligne entre la police du PDF et celle du document, en fraction de la taille. */
const HIGHER: [RegExp, number][] = [
  [/^(Arial|Helvetica)$/, 0.905 - 0.729],
  [/^Times( New Roman)?$/, 0.891 - 0.683],
  [/^Courier( New)?$/, 0.833 - 0.603],
];
const higher = (font: string) => HIGHER.find(([is]) => is.test(font))?.[1] ?? 0;

const FRAME = /<a:xfrm([^>]*)><a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="\d+" cy="(\d+)"\/>/;

/** Cadre d'une ligne de texte : sa place, sa taille de lettre et sa police ; null pour toute autre forme. */
function textFrame(shape: string) {
  if (!shape.includes('txBox="1"')) return null;
  const at = FRAME.exec(shape);
  const size = Number(/\bsz="(\d+)"/.exec(shape)?.[1]) / 100;
  if (!at || !(size > 0) || /\b(rot|flipH|flipV)=/.test(at[1]!)) return null;
  const font = /<a:latin typeface="([^"]*)"/.exec(shape)?.[1] ?? "";
  return { y: Number(at[3]) / EMU, h: Number(at[4]) / EMU, size, font };
}

/**
 * Diapositive dont les lignes en police standard sont remontées à leur place. LibreOffice donne à ces cadres exactement la
 * hauteur de la lettre ; une police fournie par le PDF, déjà bien posée, a un cadre plus haut. Règle pure.
 */
export function raisedLines(xml: string): string {
  let out = "";
  let from = 0;
  for (const s of balises(xml, "p:sp")) {
    const shape = xml.slice(s.debut, s.fin);
    const f = textFrame(shape);
    const up = f && Math.abs(f.h / f.size - 1) < 0.02 ? higher(f.font) * f.size : 0;
    if (!f || !up) continue;
    const y = Math.round((f.y - up) * EMU);
    out += xml.slice(from, s.debut) + shape.replace(FRAME, (frame) => frame.replace(/ y="-?\d+"/, () => ` y="${y}"`));
    from = s.fin;
  }
  return from ? out + xml.slice(from) : xml;
}

/**
 * Texte d'une diapositive tel qu'il est écrit dans le fichier, une ligne par paragraphe, sans les cadres posés hors de la
 * diapositive. Règle pure.
 */
export function slideText(xml: string, height = Infinity): string {
  const kept: string[] = [];
  const take = (part: string) => {
    for (const p of balises(part, "a:p")) {
      const body = p.contenu ?? "";
      const bullet = /<a:buChar char="([^"]*)"/.exec(body)?.[1];
      const text = [...balises(body, "a:t")].map((t) => plainXml(t.contenu ?? "")).join("");
      kept.push(bullet ? `${plainXml(bullet)} ${text}` : text);
    }
  };
  for (const s of balises(xml, "p:sp")) {
    const shape = xml.slice(s.debut, s.fin);
    const y = Number(FRAME.exec(shape)?.[3] ?? 0) / EMU;
    if (y < height) take(shape);
  }
  for (const t of balises(xml, "a:tbl")) take(t.contenu ?? "");
  return kept.join("\n");
}

/**
 * Texte de toutes les diapositives d'une présentation. Relu une fois mis en page, il peut paraître perdu alors qu'il est bien
 * là : ligne au ras du bas de la page, mots serrés par une police de remplacement plus large et lus d'un seul tenant.
 */
export const slidesText = (file: Uint8Array) => parMorceaux(everyText(file));

function* everyText(file: Uint8Array): Morceaux<string> {
  const files = openZip(file);
  const whole = files["ppt/presentation.xml"];
  const height = Number(/<p:sldSz\b[^>]*\bcy="(\d+)"/.exec(whole ? strFromU8(whole) : "")?.[1] ?? Infinity) / EMU;
  const kept: string[] = [];
  for (const name of Object.keys(files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
    yield;
    kept.push(slideText(strFromU8(files[name]!), height));
  }
  return kept.join("\n");
}

/** Cadre Word compté depuis le bord de la page, et sa ligne en police standard remontée à sa place. Règle pure. */
export function pageFrame(anchor: string): string {
  const font = /\bw:ascii="([^"]*)"/.exec(anchor)?.[1] ?? "";
  const size = Number(/<w:sz w:val="(\d+)"/.exec(anchor)?.[1]) / 2;
  // Seuls les noms des polices standard du PDF : une police « Arial » fournie par le document est déjà bien posée.
  const up = /^(Helvetica|Times|Courier)$/.test(font) && size > 0 ? Math.round(higher(font) * size * EMU) : 0;
  return anchor
    .replace('<wp:positionH relativeFrom="column">', '<wp:positionH relativeFrom="page">')
    .replace(
      /<wp:positionV relativeFrom="paragraph"><wp:posOffset>(-?\d+)</,
      (_, y: string) => `<wp:positionV relativeFrom="page"><wp:posOffset>${Number(y) - up}<`,
    );
}

const DOC = "word/document.xml";
const RELS = "word/_rels/document.xml.rels";
const TYPES = "[Content_Types].xml";

/** Cadres d'une page, comptés et annoncés depuis le bord de la page. */
function* framed(xml: string): Morceaux<string> {
  const parts: string[] = [];
  let from = 0;
  for (const a of balises(xml, "wp:anchor")) {
    parts.push(xml.slice(from, a.debut), pageFrame(xml.slice(a.debut, a.fin)));
    from = a.fin;
    if (parts.length % 400 === 0) yield;
  }
  parts.push(xml.slice(from));
  // Les anciens lecteurs prennent la seconde écriture du cadre : même repère.
  return parts
    .join("")
    .replaceAll(
      "position:absolute;margin-left",
      "position:absolute;mso-position-horizontal-relative:page;mso-position-vertical-relative:page;margin-left",
    );
}

const twips = (points: number) => Math.min(31_680, Math.max(144, Math.round(points * 20)));
/** Format d'une page du PDF ; Word n'accepte pas plus de 55 cm de côté. */
function section({ w, h }: { w: number; h: number }): string {
  const edge = twips(Math.min(28, w / 10, h / 10));
  return `<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="${twips(w)}" w:h="${twips(h)}"${w > h ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${edge}" w:right="${edge}" w:bottom="${edge}" w:left="${edge}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
}

/**
 * Pages converties une à une par LibreOffice, réunies en un seul Word au format du PDF (tour 53). La version 7.4 du serveur
 * oublie le format des pages et les pose toutes sur la première. null si une page ne se lit pas.
 */
export const framedPages = (pages: Uint8Array[], sizes: { w: number; h: number }[]) =>
  parMorceaux(everyPage(pages, sizes));

function* everyPage(pages: Uint8Array[], sizes: { w: number; h: number }[]): Morceaux<Uint8Array | null> {
  const whole = openZip(pages[0]!);
  if (!whole[DOC] || !whole[RELS] || !whole[TYPES] || pages.length !== sizes.length) return null;
  const first = strFromU8(whole[DOC]);
  const bodies: string[] = [];
  const links: string[] = [];
  /** Une image reprise à chaque page (logo) n'est rangée qu'une fois. */
  const stored = new Map<string, string>();
  const kinds = new Set<string>();
  for (const name of Object.keys(whole)) if (name.startsWith("word/media/")) delete whole[name];
  let frames = 0;
  for (const [i, bytes] of pages.entries()) {
    yield;
    const files = openZip(bytes);
    if (!files[DOC] || !files[RELS]) return null;
    const xml = yield* framed(strFromU8(files[DOC]));
    const [start, end] = [xml.indexOf("<w:body>"), xml.lastIndexOf("<w:sectPr")];
    if (start < 0 || end < start) return null;
    const renamed = new Map<string, string>();
    for (const r of balises(strFromU8(files[RELS]), "Relationship")) {
      const [id, type, target] = ["Id", "Type", "Target"].map(
        (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(r.attributs)?.[1] ?? "",
      ) as [string, string, string];
      if (!/\/(image|hyperlink)$/.test(type)) continue;
      let kept = target;
      const picture = files[`word/${target}`];
      if (picture) {
        const ext = /\.(\w+)$/.exec(target)?.[1] ?? "png";
        const print = createHash("sha256").update(picture).digest("hex");
        kept = stored.get(print) ?? `media/image${stored.size + 1}.${ext}`;
        stored.set(print, kept);
        kinds.add(ext);
        whole[`word/${kept}`] = picture;
      }
      renamed.set(id, `p${i + 1}${id}`);
      const mode = /\bTargetMode="External"/.test(r.attributs) ? ' TargetMode="External"' : "";
      links.push(`<Relationship Id="p${i + 1}${id}" Type="${type}" Target="${kept}"${mode}/>`);
    }
    bodies.push(
      xml
        .slice(start + "<w:body>".length, end)
        .replace(/\br:(embed|id|link)="([^"]*)"/g, (all, key: string, id: string) =>
          renamed.has(id) ? `r:${key}="${renamed.get(id)}"` : all,
        )
        .replace(/<wp:docPr id="\d+"/g, () => `<wp:docPr id="${++frames}"`),
      // La marque de fin de page tient sur une ligne d'un point : elle n'en ajoute jamais une.
      i + 1 < pages.length
        ? `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${section(sizes[i]!)}</w:pPr></w:p>`
        : section(sizes[i]!),
    );
  }
  whole[DOC] = strToU8(`${first.slice(0, first.indexOf("<w:body>"))}<w:body>${bodies.join("")}</w:body></w:document>`);
  const own = [...balises(strFromU8(whole[RELS]), "Relationship")]
    .filter((r) => !/\/(image|hyperlink)"/.test(r.attributs))
    .map((r) => `<Relationship ${r.attributs.trim()}/>`);
  whole[RELS] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${own.join("")}${links.join("")}</Relationships>`,
  );
  const types = strFromU8(whole[TYPES]);
  const missing = [...kinds].filter((ext) => !types.includes(`Extension="${ext}"`));
  whole[TYPES] = strToU8(
    types.replace(
      /<Types[^>]*>/,
      (open) =>
        open +
        missing
          .map((ext) => `<Default Extension="${ext}" ContentType="image/${ext === "jpg" ? "jpeg" : ext}"/>`)
          .join(""),
    ),
  );
  return yield* zipParMorceaux(whole);
}
