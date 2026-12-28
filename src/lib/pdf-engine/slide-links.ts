/**
 * AltairPDF, « PDF en PowerPoint » et « PDF en Word » en cadres : les liens du PDF restent cliquables (chantier 20, tour 83).
 * Règles pures.
 *
 * LibreOffice les perd tous. Chaque adresse est remise sur les mots qu'elle portait ; sans mots, sur l'image, ou sur un cadre
 * transparent posé au même endroit.
 */
import { strFromU8, strToU8 } from "fflate";
import { balises } from "@/lib/files/balises";
import { zipParMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { wordsUnder, type Area, type LinkedPage, type PageLink } from "./page-links";
import { plainXml } from "./parse";
import type { PlacedWord } from "./rows";

const EMU = 12_700;
/** Endroits comparés au plus quand le même mot revient dans une zone de texte. */
const MOST_PLACES = 200;
/** Un lien qui couvre plus de mots n'est pas un lien de texte : c'est un cadre posé sur toute une partie de page. */
const MOST_WORDS = 200;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Caractères interdits en XML : une adresse n'en porte jamais.
    .replace(/[\u0000-\u001F]/g, "");

type Span = { from: number; to: number; id: string };
type Run = { start: number; end: number; props: string; text: string; spans: Span[] };
/** Zone de texte ou case de tableau. `letters` : ses lettres sans espaces ; `at` : morceau et rang de chacune. */
type Zone = Area & { runs: Run[]; letters: string; at: [run: number, offset: number][] };

/** Lettres comparables d'un texte : sans espaces, ligatures ouvertes. */
function lettersOf(text: string): { letters: string; at: number[] } {
  let letters = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!.normalize("NFKC").replace(/\s/g, "");
    letters += c;
    for (let k = 0; k < c.length; k++) at.push(i);
  }
  return { letters, at };
}

/** Morceau de texte dans PowerPoint (« a:r ») ou dans Word (« w:r »). */
function zoneOf(xml: string, start: number, end: number, area: Area, tag: "a" | "w" = "a"): Zone | null {
  const zone: Zone = { ...area, runs: [], letters: "", at: [] };
  const inside = xml.slice(start, end);
  for (const r of balises(inside, `${tag}:r`)) {
    const body = r.contenu ?? "";
    const props = [...balises(body, `${tag}:rPr`)][0];
    const texts = [...balises(body, `${tag}:t`)];
    const text = texts[0]?.contenu;
    // Plusieurs textes dans un morceau : il ne se recoupe pas sans risque.
    if (text == null || texts.length > 1) continue;
    const run: Run = {
      start: start + r.debut,
      end: start + r.fin,
      props: props ? body.slice(props.debut, props.fin) : `<${tag}:rPr/>`,
      text: plainXml(text),
      spans: [],
    };
    if (run.props.includes("<a:hlinkClick")) continue;
    const seen = lettersOf(run.text);
    zone.letters += seen.letters;
    for (const i of seen.at) zone.at.push([zone.runs.length, i]);
    zone.runs.push(run);
  }
  return zone.letters ? zone : null;
}

function frameOf(xml: string): Area | null {
  const m = /<(?:a|p):xfrm[^>]*><a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(xml);
  if (!m) return null;
  const [x, y, w, h] = m.slice(1).map((v) => Number(v) / EMU) as [number, number, number, number];
  return { x0: x, y0: y, x1: x + w, y1: y + h };
}

/** Cases d'un tableau, placées d'après ses colonnes et ses lignes. */
function cellZones(xml: string, from: number, area: Area): Zone[] {
  const xs = [area.x0];
  for (const m of xml.matchAll(/<a:gridCol w="(\d+)"/g)) xs.push(xs.at(-1)! + Number(m[1]) / EMU);
  const out: Zone[] = [];
  let y = area.y0;
  for (const row of balises(xml, "a:tr")) {
    const high = Number(/\bh="(\d+)"/.exec(row.attributs)?.[1] ?? 0) / EMU;
    let col = 0;
    for (const cell of balises(row.contenu ?? "", "a:tc")) {
      const span = Number(/gridSpan="(\d+)"/.exec(cell.attributs)?.[1] ?? 1);
      const down = Number(/rowSpan="(\d+)"/.exec(cell.attributs)?.[1] ?? 1);
      const start = from + row.finOuverture + cell.debut;
      const place = { x0: xs[col] ?? area.x0, x1: xs[col + span] ?? area.x1, y0: y, y1: y + high * down };
      const zone = zoneOf(xml, start - from, start - from + (cell.fin - cell.debut), place);
      if (zone) out.push({ ...zone, runs: zone.runs.map((r) => ({ ...r, start: r.start + from, end: r.end + from })) });
      col++;
    }
    y += high;
  }
  return out;
}

const meets = (a: Area, b: Area) => a.x0 < b.x1 + 2 && b.x0 < a.x1 + 2 && a.y0 < b.y1 + 2 && b.y0 < a.y1 + 2;
const size = (a: Area) => Math.max(0, a.x1 - a.x0) * Math.max(0, a.y1 - a.y0);
const common = (a: Area, b: Area) =>
  size({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });

/** Place de ces lettres dans la zone ; revenues plusieurs fois, celles qui sont le plus près de la hauteur du lien. */
function placeIn(zone: Zone, letters: string, link: Area): number {
  const y = ((link.y0 + link.y1) / 2 - zone.y0) / Math.max(1, zone.y1 - zone.y0);
  const lines = Math.max(1, Math.round((zone.y1 - zone.y0) / Math.max(1, link.y1 - link.y0)));
  const x = ((link.x0 + link.x1) / 2 - zone.x0) / Math.max(1, zone.x1 - zone.x0);
  const wanted = zone.letters.length * Math.min(1, (Math.floor(y * lines) + x) / lines) - letters.length / 2;
  let best = -1;
  let tried = 0;
  for (let i = zone.letters.indexOf(letters); i >= 0 && tried++ < MOST_PLACES; i = zone.letters.indexOf(letters, i + 1))
    if (best < 0 || Math.abs(i - wanted) < Math.abs(best - wanted)) best = i;
  return best;
}

/** Pose le lien sur ces lettres, sauf si une partie en porte déjà un autre. */
function mark(zone: Zone, from: number, count: number, id: string): void {
  const parts = new Map<number, Span>();
  for (const [run, offset] of zone.at.slice(from, from + count)) {
    const part = parts.get(run);
    if (part) part.to = offset + 1;
    else parts.set(run, { from: offset, to: offset + 1, id });
  }
  for (const [run, part] of parts) if (zone.runs[run]!.spans.some((s) => s.from < part.to && part.from < s.to)) return;
  for (const [run, part] of parts) zone.runs[run]!.spans.push(part);
}

/** Le texte garde sa couleur : sans cette précision, PowerPoint le repeint dans celle des liens du thème. */
const OWN_COLOR =
  '<a:extLst><a:ext uri="{A12FA001-AC4F-418D-AE19-62706E023703}"><ahyp:hlinkClr xmlns:ahyp="http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor" val="tx"/></a:ext></a:extLst>';
const click = (id: string, color = false) =>
  `<a:hlinkClick xmlns:r="${REL}" r:id="${id}"${color ? `>${OWN_COLOR}</a:hlinkClick>` : "/>"}`;

/** Un lien suit la police, dans l'ordre que PowerPoint exige. */
function linkedProps(props: string, id: string): string {
  if (props.endsWith("/>")) return `${props.slice(0, -2)}>${click(id, true)}</a:rPr>`;
  const after = props.search(/<a:(?:hlinkMouseOver|rtl|extLst)\b|<\/a:rPr>$/);
  return props.slice(0, after) + click(id, true) + props.slice(after);
}

type Written = (run: Run, text: string, id?: string) => string;
const slideRun: Written = (r, text, id) =>
  `<a:r>${id ? linkedProps(r.props, id) : r.props}<a:t>${esc(text)}</a:t></a:r>`;
const wordRun: Written = (r, text, id) => {
  const run = `<w:r>${r.props}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  return id ? `<w:hyperlink xmlns:r="${REL}" r:id="${id}">${run}</w:hyperlink>` : run;
};

function runXml(r: Run, write: Written): string {
  const piece = (from: number, to: number, id?: string) => (to > from ? write(r, r.text.slice(from, to), id) : "");
  let out = "";
  let at = 0;
  for (const s of [...r.spans].sort((a, b) => a.from - b.from)) {
    out += piece(at, s.from) + piece(s.from, s.to, s.id);
    at = s.to;
  }
  return out + piece(at, r.text.length);
}

/** Pose un lien sur ses mots. Faux si aucun texte ne les porte. */
function markWords(zones: Zone[], link: PageLink, under: PlacedWord[], id: string): boolean {
  if (!under.length || under.length > MOST_WORDS) return false;
  const near = zones.filter((z) => meets(z, link));
  const put = (part: PlacedWord[]) => {
    const { letters } = lettersOf(part.map((w) => w.text).join(""));
    const where = unionOf(part);
    const zone = letters ? near.find((z) => meets(z, where) && z.letters.includes(letters)) : undefined;
    if (!zone) return false;
    // Deux liens posés au même endroit : le premier est gardé.
    mark(zone, placeIn(zone, letters, where), letters.length, id);
    return true;
  };
  // D'abord d'un seul tenant ; coupé entre plusieurs zones, mot par mot.
  return put(under) || under.map((w) => put([w])).some(Boolean);
}

type Edited = { from: number; to: number; xml: string };
const rewritten = (zones: Zone[], write: Written): Edited[] =>
  zones.flatMap((z) =>
    z.runs.flatMap((r) => (r.spans.length ? [{ from: r.start, to: r.end, xml: runXml(r, write) }] : [])),
  );
function edited(xml: string, edits: Edited[]): string {
  let out = "";
  let at = 0;
  for (const e of edits.sort((a, b) => a.from - b.from)) {
    out += xml.slice(at, e.from) + e.xml;
    at = e.to;
  }
  return out + xml.slice(at);
}

/** Une diapositive dont les liens sont remis. `idOf` : numéro donné à une adresse dans la diapositive. */
export function* linkedSlide(
  xml: string,
  links: PageLink[],
  words: PlacedWord[],
  idOf: (href: string) => string,
): Morceaux<string> {
  const zones: Zone[] = [];
  const pictures: (Area & { at: number })[] = [];
  // Formes groupées : leurs positions ne sont pas celles de la page, seuls des cadres transparents sont justes.
  if (!xml.includes("<p:grpSp>")) {
    for (const s of balises(xml, "p:sp")) {
      const area = frameOf(xml.slice(s.debut, s.fin));
      const zone = area && zoneOf(xml, s.debut, s.fin, area);
      if (zone) zones.push(zone);
    }
    yield;
    for (const t of balises(xml, "p:graphicFrame")) {
      const own = xml.slice(t.debut, t.fin);
      const area = frameOf(own);
      if (area) zones.push(...cellZones(own, t.debut, area));
    }
    for (const p of balises(xml, "p:pic")) {
      const own = xml.slice(p.debut, p.fin);
      const area = frameOf(own);
      const name = /<p:cNvPr [^>]*\/>/.exec(own);
      if (area && name) pictures.push({ ...area, at: p.debut + name.index + name[0].length - 2 });
    }
  }
  const edits: Edited[] = [];
  const taken = new Set<number>();
  let frames = "";
  let next = Math.max(0, ...[...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => Number(m[1])));
  for (const link of links) {
    yield;
    const id = idOf(link.href);
    const under = wordsUnder(link, words);
    if (markWords(zones, link, under, id)) continue;
    const picture = pictures.find((p) => !taken.has(p.at) && common(p, link) > 0.6 * Math.max(size(link), size(p)));
    if (picture) {
      taken.add(picture.at);
      edits.push({ from: picture.at, to: picture.at + 2, xml: `>${click(id)}</p:cNvPr>` });
      continue;
    }
    const emu = (v: number) => Math.round(v * EMU);
    next++;
    // Un cadre sans fond ne se clique pas dans PowerPoint : le fond est là, entièrement transparent.
    frames += `<p:sp><p:nvSpPr><p:cNvPr id="${next}" name="Lien ${next}">${click(id)}</p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(link.x0)}" y="${emu(link.y0)}"/><a:ext cx="${emu(link.x1 - link.x0)}" cy="${emu(link.y1 - link.y0)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
  }
  edits.push(...rewritten(zones, slideRun));
  if (frames) {
    const end = xml.lastIndexOf("</p:spTree>");
    if (end >= 0) edits.push({ from: end, to: end, xml: frames });
  }
  return edited(xml, edits);
}

const unionOf = (words: PlacedWord[]): Area => {
  const all = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const w of words) {
    all.x0 = Math.min(all.x0, w.x0);
    all.y0 = Math.min(all.y0, w.y0);
    all.x1 = Math.max(all.x1, w.x1);
    all.y1 = Math.max(all.y1, w.y1);
  }
  return all;
};

/** Adresses d'une page, numérotées, à déclarer à côté d'elle. */
function addresses() {
  const ids = new Map<string, string>();
  return {
    idOf: (href: string) => {
      const known = ids.get(href) ?? `lien${ids.size + 1}`;
      ids.set(href, known);
      return known;
    },
    into: (file: Uint8Array | undefined) => {
      const rels = file ? strFromU8(file) : `<Relationships xmlns="${RELS}"></Relationships>`;
      const at = Math.max(0, rels.lastIndexOf("</Relationships>"));
      const added = [...ids].map(
        ([href, id]) =>
          `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${esc(href)}" TargetMode="External"/>`,
      );
      return strToU8(rels.slice(0, at) + added.join("") + rels.slice(at));
    },
  };
}

/** Page ramenée au format commun de la présentation : réduite s'il le faut, puis centrée, comme `onePageSize`. */
function onSlide(page: LinkedPage, slide: { w: number; h: number }): PageLink[] {
  const scale = Math.min(1, slide.w / page.w, slide.h / page.h);
  const [dx, dy] = [(slide.w - page.w * scale) / 2, (slide.h - page.h * scale) / 2];
  return page.links.map((l) => ({
    href: l.href,
    x0: l.x0 * scale + dx,
    x1: l.x1 * scale + dx,
    y0: l.y0 * scale + dy,
    y1: l.y1 * scale + dy,
  }));
}

/** Présentation dont les liens sont remis ; null si elle n'en a aucun. `layout` : pages telles que converties. */
export function* linkedSlides(
  file: Uint8Array,
  pages: LinkedPage[],
  layout: { w: number; h: number; blocks: PlacedWord[][][] }[],
): Morceaux<Uint8Array | null> {
  if (!pages.some((p) => p.links.length) || layout.length !== pages.length) return null;
  const files = openZip(file);
  for (const [i, page] of pages.entries()) {
    const name = `ppt/slides/slide${i + 1}.xml`;
    if (!page.links.length || !files[name]) continue;
    const relsName = `ppt/slides/_rels/slide${i + 1}.xml.rels`;
    const own = addresses();
    const slide = layout[i]!;
    const xml = yield* linkedSlide(strFromU8(files[name]), onSlide(page, slide), slide.blocks.flat(2), own.idOf);
    files[name] = strToU8(xml);
    files[relsName] = own.into(files[relsName]);
  }
  return yield* zipParMorceaux(files);
}

const ANCHOR =
  /<wp:positionH [^>]*><wp:posOffset>(-?\d+)<\/wp:posOffset><\/wp:positionH><wp:positionV [^>]*><wp:posOffset>(-?\d+)<\/wp:posOffset><\/wp:positionV><wp:extent cx="(\d+)" cy="(\d+)"\/>/;

/** Une page de Word en cadres (« Même mise en page ») dont les liens de texte sont remis ; `file` tel quel sans lien. */
export function* linkedFrames(file: Uint8Array, links: PageLink[], words: PlacedWord[]): Morceaux<Uint8Array> {
  const files = links.length ? openZip(file) : {};
  const [doc, relsName] = ["word/document.xml", "word/_rels/document.xml.rels"];
  if (!files[doc] || !files[relsName]) return file;
  const xml = strFromU8(files[doc]);
  // Chaque cadre est écrit deux fois, la seconde pour les anciens lecteurs : les deux reçoivent le lien.
  const [now, old]: [Zone[], Zone[]] = [[], []];
  for (const frame of balises(xml, "mc:AlternateContent")) {
    const own = xml.slice(frame.debut, frame.fin);
    const place = ANCHOR.exec(own);
    if (!place) continue;
    const [x, y, w, h] = place.slice(1).map((v) => Number(v) / EMU) as [number, number, number, number];
    for (const [i, text] of [...balises(own, "w:txbxContent")].slice(0, 2).entries()) {
      const area = { x0: x, y0: y, x1: x + w, y1: y + h };
      const zone = zoneOf(xml, frame.debut + text.debut, frame.debut + text.fin, area, "w");
      if (zone) (i ? old : now).push(zone);
    }
  }
  const ids = addresses();
  for (const link of links) {
    yield;
    const under = wordsUnder(link, words);
    for (const zones of [now, old]) markWords(zones, link, under, ids.idOf(link.href));
  }
  files[doc] = strToU8(edited(xml, [...rewritten(now, wordRun), ...rewritten(old, wordRun)]));
  files[relsName] = ids.into(files[relsName]);
  return yield* zipParMorceaux(files);
}
