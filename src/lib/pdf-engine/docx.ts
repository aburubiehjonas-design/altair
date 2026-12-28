/**
 * AltairPDF : écriture d'un document Word (.docx) avec de vrais paragraphes, tableaux et images (chantier 20, tour 10).
 * Longueurs en points. Règles pures : aucune lecture de fichier, aucun calcul d'argent.
 */
import { strToU8, zipSync, type Zippable } from "fflate";
import { compteur, parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { zipHorsDuFil } from "@/lib/files/zip-hors-du-fil";
import { isRtl } from "./right-to-left";
import { dotted } from "./parse";

export type Run = {
  text: string;
  bold: boolean;
  italic: boolean;
  size: number;
  font: string;
  color: string;
  link?: string;
  /** Souligné ou barré. */
  mark?: "under" | "strike";
  /** En exposant ou en indice. */
  lift?: "up" | "down";
  /** Surligné : couleur (« rrggbb ») posée derrière ces mots seulement. */
  back?: string;
  /** De la couleur de la page, écrit dans le PDF sur une image ou un fond. */
  pale?: boolean;
};
export type Align = "left" | "center" | "right" | "both";
export type Para = {
  kind: "para";
  runs: Run[];
  align: Align;
  /** Hauteur de ligne ; espace avant ; retraits à gauche, à droite et de première ligne. */
  line: number;
  /** Nombre de lignes dans le PDF. */
  rows?: number;
  before: number;
  left: number;
  right: number;
  first: number;
  /** Niveau de titre (1 ou 2), 0 pour du texte. */
  title: 0 | 1 | 2;
  /** Fond coloré (« rrggbb »), null si la page est blanche à cet endroit. */
  shade: string | null;
};
export type Picture = {
  kind: "image";
  bytes: Uint8Array;
  ext: "png" | "jpg";
  /** Ce qui est écrit dans l'image : lu à voix haute, et retrouvé par la recherche. */
  alt?: string;
  w: number;
  h: number;
  align: Align;
  left: number;
  before: number;
};
/** Image qui remplit la page, derrière le texte. */
export type Backdrop = Pick<Picture, "bytes" | "ext">;
export type TableCell = {
  span: number;
  /** « start » : première case d'une fusion vers le bas, « more » : la suite. */
  down: "start" | "more" | null;
  content: Item[];
  shade: string | null;
};
export type Table = {
  kind: "table";
  left: number;
  cols: number[];
  rows: { height: number; cells: TableCell[] }[];
  borders: boolean;
  before: number;
  /** Lignes de titres, répétées par Word en haut de chaque page. */
  head?: number;
};
export type Item = Para | Picture | Table;
/** Pages de même taille à la suite. */
export type Section = {
  w: number;
  h: number;
  margin: { top: number; right: number; bottom: number; left: number };
  pages: Item[][];
  /** Image de fond de chaque page, derrière le texte. Partout la même, elle est mise dans l'en-tête. */
  backs?: (Backdrop | null)[];
  top?: Repeated;
  bottom?: Repeated;
  /** Numéro de la première page, quand il ne suit pas celui des pages d'avant. */
  start?: number;
  /** La première page porte un numéro pair. */
  opensEven?: boolean;
};
/** En-tête ou pied : son contenu et sa distance au bord de la page. */
export type Repeated = {
  items: Item[];
  /** Document relié : ce que montrent les pages paires, quand elles diffèrent des impaires. */
  even?: Item[];
  edge: number;
  /** Absent de la première page (couverture). */
  cover: boolean;
};

/** Repères du numéro de page et du nombre de pages : des caractères réservés, qu'aucun texte n'emploie. */
export const PAGE_MARK = "\ufdd0";
export const PAGES_MARK = "\ufdd1";

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Word s'arrête à 22 pouces : une affiche est réduite à cette taille, textes compris. */
const PAGE_MOST = 1584;

/** Texte sûr en XML : les caractères de commande, interdits, sont retirés. */
const esc = (s: string) =>
  dotted(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Seuls un site ou une adresse e-mail deviennent un lien : jamais un fichier ni un programme. */
export const safeLink = (href: string | undefined) => (href && /^(https?:\/\/|mailto:)/i.test(href) ? href : undefined);

type Document = [sections: Section[], title: string, paper?: string | null, tight?: number];

/** Document court, écrit d'une traite. */
export function docx(...document: Document): Uint8Array {
  const work = docxFiles(...document);
  for (;;) {
    const step = work.next();
    if (step.done) return zipSync(step.value, { level: 6 });
  }
}

/** Le même document, écrit page par page et compressé hors du fil principal : 300 pages arrêtaient le serveur (C13-198). */
export const longDocx = async (...document: Document): Promise<Uint8Array> =>
  zipHorsDuFil(await parMorceaux(docxFiles(...document)));

function* docxFiles(sections: Section[], title: string, paper: string | null = null, tight = 1): Morceaux<Zippable> {
  let k = 1;
  /** Part de leur taille que gardent textes, interlignes et hauteurs ; les largeurs et le pied ne changent pas. */
  let fit = tight;
  /** Points en vingtièmes de point, l'unité de Word. */
  const tw = (pt: number) => Math.round(pt * k * 20);
  const emu = (pt: number) => Math.round(pt * k * 12700);
  const files: Zippable = {};
  const rels = new Set([`<Relationship Id="rS" Type="${REL}/styles" Target="styles.xml"/>`]);
  /** Liens et images de la partie en cours d'écriture : le document, un en-tête ou un pied a chacun les siens. */
  let part = rels;
  const links = new Map<string, string>();
  const media = new Map<Uint8Array, string>();
  let drawings = 0;

  const linkId = (href: string) => {
    let id = links.get(href);
    if (!id) {
      id = `rL${links.size + 1}`;
      links.set(href, id);
    }
    part.add(`<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${esc(href)}" TargetMode="External"/>`);
    return id;
  };
  const run = (r: Run) => {
    const font = esc(r.font);
    const size = Math.max(2, Math.round(r.size * k * fit * 2));
    const props = [
      `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`,
      r.bold ? "<w:b/>" : "",
      r.italic ? "<w:i/>" : "",
      r.mark === "strike" ? "<w:strike/>" : "",
      `<w:color w:val="${r.color}"/>`,
      `<w:sz w:val="${size}"/>`,
      // Arabe, hébreu : Word prend alors sa propre taille pour ces écritures, et lit la suite de droite à gauche.
      isRtl(r.text) ? `<w:szCs w:val="${size}"/>` : "",
      r.mark === "under" ? '<w:u w:val="single"/>' : "",
      r.back ? `<w:shd w:val="clear" w:color="auto" w:fill="${r.back}"/>` : "",
      r.lift ? `<w:vertAlign w:val="${r.lift === "up" ? "superscript" : "subscript"}"/>` : "",
      isRtl(r.text) ? "<w:rtl/>" : "",
    ].join("");
    const piece = (inner: string) => `<w:r><w:rPr>${props}</w:rPr>${inner}</w:r>`;
    const field = (name: string) =>
      `${piece('<w:fldChar w:fldCharType="begin"/>')}${piece(`<w:instrText xml:space="preserve"> ${name} </w:instrText>`)}${piece('<w:fldChar w:fldCharType="separate"/>')}${piece("<w:t>1</w:t>")}${piece('<w:fldChar w:fldCharType="end"/>')}`;
    const xml = r.text
      .split(/([\ufdd0\ufdd1\t])/)
      .filter((t, i) => t || !i)
      .map((t) =>
        t === "\t"
          ? piece("<w:tab/>")
          : t === PAGE_MARK
            ? field("PAGE")
            : t === PAGES_MARK
              ? field("NUMPAGES")
              : piece(`<w:t xml:space="preserve">${esc(t)}</w:t>`),
      )
      .join("");
    const href = safeLink(r.link);
    return href ? `<w:hyperlink r:id="${linkId(href)}">${xml}</w:hyperlink>` : xml;
  };
  /** Paragraphe jusqu'à ses mots, qui se ferme par `</w:p>`. */
  const paraStart = (p: Para, extra = "", before = p.before) => {
    const line = p.line > 0 ? ` w:line="${tw(p.line * fit)}" w:lineRule="exact"` : "";
    const first = p.first > 0 ? ` w:firstLine="${tw(p.first)}"` : p.first < 0 ? ` w:hanging="${tw(-p.first)}"` : "";
    return `<w:p><w:pPr>${p.title ? `<w:pStyle w:val="Titre${p.title}"/>` : ""}${extra}${p.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${p.shade}"/>` : ""}<w:spacing w:before="${tw(before * fit)}" w:after="0"${line}/><w:ind w:left="${tw(p.left)}" w:right="${tw(p.right)}"${first}/><w:jc w:val="${p.align}"/></w:pPr>`;
  };
  const para = (p: Para) => `${paraStart(p)}${p.runs.map(run).join("")}</w:p>`;
  const mediaOf = (m: Backdrop) => {
    let name = media.get(m.bytes);
    if (!name) {
      name = `image${media.size + 1}.${m.ext}`;
      media.set(m.bytes, name);
      files[`word/media/${name}`] = [m.bytes, { level: 0 }];
    }
    const id = `rI${/\d+/.exec(name)![0]}`;
    part.add(`<Relationship Id="${id}" Type="${REL}/image" Target="media/${name}"/>`);
    return { id, name, n: ++drawings };
  };
  const graphic = ({ id, name, n }: ReturnType<typeof mediaOf>, size: string) =>
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
  /** Fond de page, dans un paragraphe minuscule. */
  const backdrop = (b: Backdrop, w: number, h: number, extra = "") => {
    const at = mediaOf(b);
    const size = `cx="${emu(w)}" cy="${emu(h)}"`;
    const place = (axis: "H" | "V") =>
      `<wp:position${axis} relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:position${axis}>`;
    return `<w:p><w:pPr>${extra}<w:spacing w:before="0" w:after="0" w:line="${tw(1)}" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:sz w:val="2"/></w:rPr><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="1" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>${place("H")}${place("V")}<wp:extent ${size}/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${at.n}" name="Fond ${at.n}"/><wp:cNvGraphicFramePr/>${graphic(at, size)}</wp:anchor></w:drawing></w:r></w:p>`;
  };
  const picture = (m: Picture, extra: string) => {
    const at = mediaOf(m);
    const size = `cx="${emu(m.w * fit)}" cy="${emu(m.h * fit)}"`;
    return `<w:p><w:pPr>${extra}<w:spacing w:before="${tw(m.before * fit)}" w:after="0"/><w:ind w:left="${tw(m.left)}"/><w:jc w:val="${m.align}"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:docPr id="${at.n}" name="Image ${at.n}"${m.alt ? ` descr="${esc(m.alt)}"` : ""}/>${graphic(at, size)}</wp:inline></w:drawing></w:r></w:p>`;
  };
  /** Paragraphe vide et minuscule : Word en demande un après un tableau, et avant lui pour changer de page. */
  const gap = (height: number, extra = "") =>
    `<w:p><w:pPr>${extra}<w:spacing w:before="0" w:after="0" w:line="${tw(Math.max(1, height * fit))}" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>`;
  const table = (t: Table) => {
    const side = (n: string) =>
      `<w:${n} w:val="${t.borders ? "single" : "nil"}"${t.borders ? ' w:sz="4" w:space="0" w:color="808080"' : ""}/>`;
    const cell = (c: TableCell, at: number) => {
      const width = t.cols.slice(at, at + c.span).reduce((s, w) => s + w, 0);
      const down = c.down === "start" ? '<w:vMerge w:val="restart"/>' : c.down === "more" ? "<w:vMerge/>" : "";
      return `<w:tc><w:tcPr><w:tcW w:w="${tw(width)}" w:type="dxa"/>${c.span > 1 ? `<w:gridSpan w:val="${c.span}"/>` : ""}${down}${c.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${c.shade}"/>` : ""}</w:tcPr>${c.content.length ? c.content.map(itemXml).join("") : gap(1)}</w:tc>`;
    };
    const row = (r: Table["rows"][number], n: number) => {
      let at = 0;
      const cells = r.cells.map((c) => {
        const xml = cell(c, at);
        at += c.span;
        return xml;
      });
      // Colonnes côte à côte : une ligne haute comme la page doit pouvoir continuer sur la suivante.
      const whole = r.height < 200 && r.cells.every((c) => c.content.every((x) => x.kind !== "table"));
      return `<w:tr><w:trPr>${whole ? "<w:cantSplit/>" : ""}<w:trHeight w:val="${tw(r.height * fit)}" w:hRule="atLeast"/>${n < (t.head ?? 0) ? "<w:tblHeader/>" : ""}</w:trPr>${cells.join("")}</w:tr>`;
    };
    const sides = ["top", "left", "bottom", "right", "insideH", "insideV"].map(side).join("");
    const start = `<w:tbl><w:tblPr><w:tblW w:w="${tw(t.cols.reduce((s, w) => s + w, 0))}" w:type="dxa"/><w:tblInd w:w="${tw(t.left)}" w:type="dxa"/><w:tblBorders>${sides}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="30" w:type="dxa"/><w:right w:w="30" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${t.cols.map((w) => `<w:gridCol w:w="${tw(w)}"/>`).join("")}</w:tblGrid>`;
    return { start, row, end: `</w:tbl>${gap(1)}` };
  };
  const wholeTable = (t: Table) => {
    const { start, row, end } = table(t);
    return `${start}${t.rows.map(row).join("")}${end}`;
  };

  const itemXml = (it: Item): string =>
    it.kind === "para"
      ? para(it)
      : it.kind === "image"
        ? picture(it, "")
        : (it.before > 1 ? gap(it.before) : "") + wholeTable(it);
  const repeated: string[] = [];
  const partRels = (list: Set<string>) =>
    strToU8(
      `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${[...list].join("")}</Relationships>`,
    );
  /** En-tête ou pied écrit dans son propre fichier. Vide, il empêche celui de la section d'avant de se répéter. */
  const repeat = (
    kind: "header" | "footer",
    what: Item[] | undefined,
    page: "default" | "even" | "first",
    behind?: () => string,
  ) => {
    const name = `${kind}${repeated.length + 1}.xml`;
    repeated.push(name);
    const tag = kind === "header" ? "hdr" : "ftr";
    part = new Set();
    fit = 1;
    const xml = (behind?.() ?? "") + (what?.map(itemXml).join("") ?? "");
    fit = tight;
    files[`word/${name}`] = strToU8(`${HEAD}<w:${tag} ${NS}>${xml || gap(1)}</w:${tag}>`);
    if (part.size) files[`word/_rels/${name}.rels`] = partRels(part);
    part = rels;
    rels.add(`<Relationship Id="rH${repeated.length}" Type="${REL}/${kind}" Target="${name}"/>`);
    return `<w:${kind}Reference w:type="${page}" r:id="rH${repeated.length}"/>`;
  };
  /** Le fond commun à toutes les pages de la section. */
  const shared = (s: Section) => {
    const [first] = s.backs ?? [];
    return first && s.backs!.every((b) => b?.bytes === first.bytes) ? first : null;
  };
  const anyTop = sections.some((s) => s.top || shared(s));
  const anyBottom = sections.some((s) => s.bottom);
  // Réglage de tout le document : chaque section dit alors ce que portent ses pages paires.
  const facing = sections.some((s) => s.top?.even || s.bottom?.even);

  const body: string[] = [];
  const tired = compteur();
  for (const [si, s] of sections.entries()) {
    const { margin: m } = s;
    k = Math.min(1, PAGE_MOST / Math.max(s.w, s.h));
    const cover = !!(s.top?.cover || s.bottom?.cover);
    const same = shared(s);
    const both = (kind: "header" | "footer", what: Repeated | undefined) => {
      const even = what?.even ?? what?.items;
      const opening = what?.cover ? undefined : s.opensEven ? even : what?.items;
      const behind = kind === "header" && same ? () => backdrop(same, s.w, s.h) : undefined;
      return [
        repeat(kind, what?.items, "default", behind),
        facing ? repeat(kind, even, "even", behind) : "",
        cover ? repeat(kind, opening, "first", behind) : "",
      ].join("");
    };
    const refs = `${anyTop ? both("header", s.top) : ""}${anyBottom ? both("footer", s.bottom) : ""}`;
    const extras = `${s.start === undefined ? "" : `<w:pgNumType w:start="${s.start}"/>`}${cover ? "<w:titlePg/>" : ""}`;
    const props = `<w:sectPr>${refs}<w:pgSz w:w="${tw(s.w)}" w:h="${tw(s.h)}"${s.w > s.h ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${tw(m.top)}" w:right="${tw(m.right)}" w:bottom="${tw(m.bottom)}" w:left="${tw(m.left)}" w:header="${tw(s.top?.edge ?? 0)}" w:footer="${tw(s.bottom?.edge ?? 0)}" w:gutter="0"/>${extras}</w:sectPr>`;
    for (const [pi, items] of s.pages.entries()) {
      yield;
      const own = same ? null : s.backs?.[pi];
      const turn = pi ? "<w:pageBreakBefore/>" : "";
      if (own) body.push(backdrop(own, s.w, s.h, turn));
      const fresh = own ? "" : turn;
      if (!items.length) body.push(gap(1, fresh));
      for (const [i, it] of items.entries()) {
        const extra = i ? "" : fresh;
        // Des pages réunies font un seul paragraphe ou un seul tableau, parfois très long : lui aussi s'écrit par morceaux.
        if (it.kind === "para") {
          body.push(paraStart(it, extra));
          for (const r of it.runs) {
            if (tired(r.text.length)) yield;
            body.push(run(r));
          }
          body.push("</w:p>");
        } else if (it.kind === "image") body.push(picture(it, extra));
        else {
          if (extra || it.before > 1 || !i) body.push(gap(it.before, extra));
          const { start, row, end } = table(it);
          body.push(start);
          for (const [n, line] of it.rows.entries()) {
            if (tired(line.cells.length * 400)) yield;
            body.push(row(line, n));
          }
          body.push(end);
        }
      }
    }
    body.push(
      si < sections.length - 1
        ? `<w:p><w:pPr><w:spacing w:after="0" w:line="20" w:lineRule="exact"/>${props}</w:pPr></w:p>`
        : props,
    );
  }

  const heading = (n: number) =>
    `<w:style w:type="paragraph" w:styleId="Titre${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`;
  files["word/document.xml"] = strToU8(
    `${HEAD}<w:document ${NS}>${paper ? `<w:background w:color="${paper}"/>` : ""}<w:body>${body.join("")}</w:body></w:document>`,
  );
  files["word/styles.xml"] = strToU8(
    `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/><w:lang w:val="fr-FR"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1)}${heading(2)}</w:styles>`,
  );
  const settings = `${paper ? "<w:displayBackgroundShape/>" : ""}${facing ? "<w:evenAndOddHeaders/>" : ""}`;
  if (settings) {
    rels.add(`<Relationship Id="rP" Type="${REL}/settings" Target="settings.xml"/>`);
    files["word/settings.xml"] = strToU8(`${HEAD}<w:settings ${NS}>${settings}</w:settings>`);
  }
  files["word/_rels/document.xml.rels"] = partRels(rels);
  files["_rels/.rels"] = strToU8(
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  files["docProps/core.xml"] = strToU8(
    `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`,
  );
  const type = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  files["[Content_Types].xml"] = strToU8(
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="${type}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${type}.styles+xml"/>${repeated.map((n) => `<Override PartName="/word/${n}" ContentType="${type}.${n.startsWith("h") ? "header" : "footer"}+xml"/>`).join("")}${settings ? `<Override PartName="/word/settings.xml" ContentType="${type}.settings+xml"/>` : ""}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  return files;
}
