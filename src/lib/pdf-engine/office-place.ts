/**
 * Place exacte du texte dans les Word et PowerPoint écrits par LibreOffice depuis un PDF (tour 46).
 *
 * - Word « Même mise en page » : la place de chaque cadre est comptée depuis le bord de la page, mais annoncée depuis la marge
 *   (1 cm) : tout le document glissait d'un centimètre vers la droite et vers le bas.
 * - Helvetica, Times et Courier : LibreOffice pose le haut de la ligne avec les mesures de la police du PDF, puis l'écrit en
 *   Arial, Times New Roman ou Courier New, plus hautes : le texte descendait d'un cinquième de sa taille.
 */
import { closest, placesOf, scaled, scaleOf, weighFrame, type Fits } from "./font-fit";
import { wordFonts } from "./font-names";
import { createHash } from "node:crypto";
import { strFromU8, strToU8 } from "fflate";
import { balises } from "@/lib/files/balises";
import { type Morceaux, parMorceaux, zipParMorceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { dotted, plainXml } from "./parse";
import type { PlacedWord } from "./rows";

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

/** Largeur donnée en plus aux cadres de texte. */
const WIDER = 1.4;

/**
 * Texte écrit à la verticale : un cadre tourné d'un quart de tour, que Word montre bien et que LibreOffice, Pages ou Google
 * Docs couchent sur ses voisins. Un cadre droit dont le texte monte (« vert270 ») ou descend se lit pareil partout. Règle pure.
 */
export function uprightFrame(anchor: string): string {
  const turn = /<a:xfrm rot="(5400000|16200000)">/.exec(anchor);
  const size = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(anchor);
  const place = [...anchor.matchAll(/<wp:posOffset>(-?\d+)</g)].map((m) => Number(m[1]));
  if (!turn || !size || place.length !== 2 || !anchor.includes('txBox="1"')) return anchor;
  const up = turn[1] === "16200000";
  const [long, thick] = [Number(size[1]), Number(size[2])];
  const room = Math.round(long * WIDER + 3 * EMU);
  // Le milieu du cadre ne bouge pas ; la place en plus s'ajoute là où le texte finit.
  const at = [
    Math.round(place[0]! + (long - thick) / 2),
    Math.round(place[1]! - (long - thick) / 2 - (up ? room - long : 0)),
  ];
  let n = 0;
  return anchor
    .replace(turn[0], "<a:xfrm>")
    .replace(/<wp:posOffset>-?\d+</g, () => `<wp:posOffset>${at[n++]}<`)
    .replace(size[0], `<wp:extent cx="${thick}" cy="${room}"`)
    .replace(/<a:ext cx="\d+" cy="\d+"/, `<a:ext cx="${thick}" cy="${room}"`)
    .replace(/<wps:bodyPr\b/, `<wps:bodyPr vert="${up ? "vert270" : "vert"}"`);
}

/** Cadre Word compté depuis le bord de la page, et sa ligne en police standard remontée à sa place. Règle pure. */
export function pageFrame(anchor: string): string {
  const font = /\bw:ascii="([^"]*)"/.exec(anchor)?.[1] ?? "";
  const size = Number(/<w:sz w:val="(\d+)"/.exec(anchor)?.[1]) / 2;
  // Seuls les noms des polices standard du PDF : une police « Arial » fournie par le document est déjà bien posée.
  const up = /^(Helvetica|Times|Courier)$/.test(font) && size > 0 ? Math.round(higher(font) * size * EMU) : 0;
  // Le cadre a juste la largeur du texte : au moindre écart de police, la fin de la ligne passait dessous et disparaissait.
  const roomy = anchor.includes('txBox="1"') && !/ rot="| vert="|<w:bidi w:val="1"/.test(anchor);
  const wider = (_: string, before: string, cx: string) => `${before}${Math.round(Number(cx) * WIDER + 3 * EMU)}"`;
  return (
    (roomy ? anchor.replace(/(<wp:extent cx=")(\d+)"/, wider).replace(/(<a:ext cx=")(\d+)"/, wider) : anchor)
      .replace('<wp:positionH relativeFrom="column">', '<wp:positionH relativeFrom="page">')
      // Chaque cadre a sa place dans la page : aucun n'écarte les autres. Des cadres qui se touchent se repoussaient sans fin.
      .replace(/<wp:wrapSquare\b[^>]*\/>/, "<wp:wrapNone/>")
      // Sans habillage, un cadre « derrière le texte » serait difficile à cliquer dans Word ; leur ordre reste le même.
      .replace(/^(<wp:anchor\b[^>]*?) behindDoc="1"/, '$1 behindDoc="0"')
      .replace(
        /<wp:positionV relativeFrom="paragraph"><wp:posOffset>(-?\d+)</,
        (_, y: string) => `<wp:positionV relativeFrom="page"><wp:posOffset>${Number(y) - up}<`,
      )
  );
}

/** Cadres tenus par un même paragraphe, et paragraphes ajoutés au plus dans une page. */
const FRAMES_TOGETHER = 50;
const MOST_ANCHORS = 20;
/** Paragraphe d'un point de haut : il porte des cadres sans prendre de place. */
const THIN_LINE = '<w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr>';

/**
 * Page dont les cadres sont portés par plusieurs paragraphes. LibreOffice les accroche tous au premier, et son temps
 * d'ouverture croît comme le carré des cadres d'un même paragraphe : une page justifiée, un cadre par mot, prenait 50 s.
 * Leur place, comptée depuis le bord de la page, n'en dépend pas.
 */
export function* sharedAnchors(xml: string): Morceaux<string> {
  const ends: number[] = [];
  // Cadres, puis traits et aplats que LibreOffice n'écrit que dans l'ancienne forme, entre les cadres.
  const between = function* (from: number, to: number) {
    const gap = xml.slice(from, to);
    for (const p of balises(gap, "w:pict")) yield from + p.fin;
  };
  let from = 0;
  for (const s of balises(xml, "mc:AlternateContent")) {
    const gap = xml.slice(from, s.debut);
    // Un cadre dans un autre, ou un lien autour d'un cadre, se couperait en deux : la page est laissée telle quelle.
    if (s.contenu?.includes("<mc:AlternateContent") || gap.includes("<w:hyperlink")) return xml;
    if (gap.lastIndexOf("<w:pict") > gap.lastIndexOf("</w:pict>")) return xml;
    ends.push(...between(from, s.debut), s.fin);
    from = s.fin;
    yield;
  }
  ends.push(...between(from, xml.length));
  // Seulement entre deux formes d'une même suite : on y ferme le paragraphe pour en ouvrir un autre.
  const cuts = ends.filter((at) => xml.startsWith("<mc:AlternateContent>", at) || xml.startsWith("<w:pict>", at));
  const step = Math.max(FRAMES_TOGETHER, Math.ceil(cuts.length / MOST_ANCHORS));
  const parts: string[] = [];
  from = 0;
  for (let i = step - 1; i < cuts.length; i += step) {
    parts.push(xml.slice(from, cuts[i]));
    from = cuts[i]!;
  }
  parts.push(xml.slice(from));
  return parts.join(`</w:r></w:p><w:p>${THIN_LINE}<w:r>`);
}

const DOC = "word/document.xml";
const RELS = "word/_rels/document.xml.rels";
const TYPES = "[Content_Types].xml";

/** Lettres seules dans leur cadre à partir desquelles une page est dite écrite lettre par lettre. */
const LONE_LETTERS = 100;
/** Blanc le plus large entre deux lettres d'un même texte, et recouvrement permis, en part du corps. */
const LETTER_GAP = 0.45;

/** Cadre d'une seule ligne de texte ; `same` : tout ce que deux lettres d'un même texte ont en commun. */
function letterOf(block: string) {
  const texts = [...balises(block, "w:t")].map((t) => t.contenu ?? "");
  if (texts.length !== 2 || texts[0] !== texts[1] || / rot="| vert="|<w:bidi w:val="1"/.test(block)) return null;
  const x = Number(/<wp:positionH\b[^>]*><wp:posOffset>(-?\d+)</.exec(block)?.[1] ?? NaN);
  const wide = Number(/<wp:extent cx="(\d+)"/.exec(block)?.[1] ?? NaN);
  const size = (Number(/<w:sz w:val="(\d+)"/.exec(block)?.[1] ?? NaN) / 2) * EMU;
  if (![x, wide, size].every(Number.isFinite)) return null;
  const same = block
    .replace(/<w:t\b[^>]*>[^<]*</g, "<w:t><")
    .replace(/(<wp:positionH\b[^>]*><wp:posOffset>)-?\d+/, "$1")
    .replace(/(<(?:wp:extent|a:ext) cx=")\d+/g, "$1")
    // Le débord d'une lettre penchée ou pointue, et la forme type que seul le premier cadre d'une page annonce.
    .replace(/<wp:effectExtent\b[^>]*>/, "")
    .replace(/<v:shapetype\b.*?<\/v:shapetype>/s, "")
    .replace(/ (?:relativeHeight|ID|id|name)="[^"]*"/g, "")
    .replace(/margin-left:[^;]*;|;width:[^;]*/g, "");
  return { x, end: x + wide, size, text: texts[0]!, same };
}

/** Une lettre, ou un signe écrit par son code (« &amp; »). */
const isLetter = (text: string) => /^(?:[^&]|&[^;]{1,8};)$/u.test(text);

/**
 * Page écrite lettre par lettre : LibreOffice en fait un cadre par lettre, que personne ne peut corriger et qui met deux minutes
 * à s'ouvrir. Les lettres qui se suivent, dans la même écriture et sur la même ligne, reviennent dans un seul cadre. Règle pure.
 */
export function* joinedLetters(xml: string): Morceaux<string> {
  const blocks: { debut: number; fin: number; letter: ReturnType<typeof letterOf> }[] = [];
  let lone = 0;
  for (const b of balises(xml, "mc:AlternateContent")) {
    const letter = letterOf(xml.slice(b.debut, b.fin));
    if (letter && isLetter(letter.text)) lone++;
    blocks.push({ debut: b.debut, fin: b.fin, letter });
    if (blocks.length % 200 === 0) yield;
  }
  if (lone < LONE_LETTERS) return xml;
  const parts: string[] = [];
  let from = 0;
  for (let i = 0; i < blocks.length; i++) {
    const { debut, fin, letter: first } = blocks[i]!;
    parts.push(xml.slice(from, debut));
    from = fin;
    let last = i;
    const texts = [first?.text ?? ""];
    if (first && isLetter(first.text))
      for (let next = blocks[i + 1]; next?.letter && next.debut === blocks[last]!.fin; next = blocks[last + 1]) {
        const [a, b] = [blocks[last]!.letter!, next.letter];
        const near = b.x > a.x && Math.abs(b.x - a.end) < LETTER_GAP * a.size;
        if (!near || b.same !== first.same || !isLetter(b.text)) break;
        texts.push(b.text);
        last++;
      }
    const block = xml.slice(debut, fin);
    if (last > i) {
      const wide = blocks[last]!.letter!.end - first!.x;
      const text = dotted(texts.join(""));
      from = blocks[last]!.fin;
      i = last;
      parts.push(
        block
          .replace(/<w:t\b[^>]*>[^<]*</g, () => `<w:t xml:space="preserve">${text}<`)
          .replace(/(<(?:wp:extent|a:ext) cx=")\d+/g, `$1${wide}`)
          .replace(/;width:[^;]*/, `;width:${Math.round((wide / EMU) * 100) / 100}pt`),
      );
    } else parts.push(block);
    if (parts.length % 400 === 0) yield;
  }
  parts.push(xml.slice(from));
  return parts.join("");
}

/** Cadres d'une page, comptés et annoncés depuis le bord de la page. `lines` : ses lignes de mots, lues par Poppler. */
function* framed(xml: string, lines: PlacedWord[][], fits: Fits): Morceaux<string> {
  const places = placesOf(lines);
  const anchors: { debut: number; fin: number; weighed: ReturnType<typeof weighFrame> }[] = [];
  for (const a of balises(xml, "wp:anchor")) {
    anchors.push({ debut: a.debut, fin: a.fin, weighed: weighFrame(xml.slice(a.debut, a.fin), places, fits) });
    if (anchors.length % 200 === 0) yield;
  }
  const parts: string[] = [];
  let from = 0;
  for (const { debut, fin, weighed } of anchors) {
    const anchor = pageFrame(uprightFrame(xml.slice(debut, fin)));
    parts.push(xml.slice(from, debut), weighed ? scaled(anchor, scaleOf(weighed, fits)) : anchor);
    from = fin;
    if (parts.length % 400 === 0) yield;
  }
  parts.push(xml.slice(from));
  // Après la pose des cadres, qui dépend du nom de départ.
  const placed = parts.join("");
  const named: string[] = [];
  from = 0;
  for (const r of balises(placed, "w:rPr")) {
    named.push(
      placed.slice(from, r.debut),
      wordFonts(placed.slice(r.debut, r.fin), (name) => closest(name, fits)),
    );
    from = r.fin;
    if (named.length % 400 === 0) yield;
  }
  named.push(placed.slice(from));
  // Les anciens lecteurs prennent la seconde écriture du cadre : même repère, et rien n'écarte rien là non plus.
  return named
    .join("")
    .replaceAll('<w10:wrap type="square"/>', "")
    .replaceAll(
      "position:absolute;margin-left",
      "position:absolute;mso-position-horizontal-relative:page;mso-position-vertical-relative:page;margin-left",
    );
}

/**
 * Traits d'une page remis à leur place. LibreOffice réunit en une forme les traits d'un tableau, mais compte chacun depuis la fin
 * du précédent au lieu de son début : ils s'écartaient en escalier. Il ferme aussi chaque trait ouvert, d'où des diagonales.
 * Le coin de la forme, lui, est juste. Règle pure.
 */
export function placedStrokes(shape: string): string {
  const drawn = / coordsize="\d+,\d+" path="(m-?\d[-\d,mlxe]*)"/.exec(shape);
  const size = /;width:[\d.]+pt;height:[\d.]+pt/.exec(shape);
  if (!drawn || !size) return shape;
  const strokes = drawn[1]!.split("m").flatMap((part) => {
    const points = part
      .replace(/[xe]/g, "")
      .split("l")
      .map((p) => p.split(",").map(Number));
    return part ? [points] : [];
  });
  if (strokes.some((points) => points.some((p) => p.length !== 2 || !p.every(Number.isSafeInteger)))) return shape;
  let [dx, dy, open] = [0, 0, false];
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const points of strokes) {
    const [first, last] = [points[0]!, points.at(-1)!];
    const [goneX, goneY] = [last[0]! - first[0]!, last[1]! - first[1]!];
    if (goneX || goneY) open = true;
    for (const p of points) {
      p[0]! -= dx;
      p[1]! -= dy;
      [left, right] = [Math.min(left, p[0]!), Math.max(right, p[0]!)];
      [top, bottom] = [Math.min(top, p[1]!), Math.max(bottom, p[1]!)];
    }
    dx += goneX;
    dy += goneY;
  }
  if (!open) return shape;
  const [w, h] = [right - left + 1, bottom - top + 1];
  const path = strokes.map((points) => `m${points.map((p) => `${p[0]! - left},${p[1]! - top}`).join("l")}`).join("");
  // Coordonnées en centièmes de millimètre.
  const points = (n: number) => `${((n * 72) / 2540).toFixed(2)}pt`;
  return shape
    .replace(drawn[0], () => ` coordsize="${w},${h}" path="${path}e"`)
    .replace(size[0], () => `;width:${points(w)};height:${points(h)}`);
}

const NAMED = /^<v:shape id="[^"]*" ID="([^"]*)"/;

/** Une forme pleine écrite dans l'ancien format ? Sans rang, elle passerait par-dessus les textes et les courbes de la page. */
export function hasFills(page: Uint8Array): boolean {
  const doc = openZip(page)[DOC];
  if (!doc) return false;
  for (const s of balises(strFromU8(doc), "v:shape")) if (/ fillcolor="/.test(s.attributs)) return true;
  return false;
}

/** Rang de chaque forme de la page, lu dans la même page convertie en ODT : le Word de LibreOffice l'oublie pour certaines. */
export function shapeRanks(odt: Uint8Array): Map<string, number> {
  const content = openZip(odt)["content.xml"];
  const ranks = new Map<string, number>();
  for (const [tag] of (content ? strFromU8(content) : "").matchAll(/<draw:[a-z-]+ [^<>]*>/g)) {
    const name = / draw:name="([^"]*)"/.exec(tag)?.[1];
    const rank = Number(/ draw:z-index="(\d+)"/.exec(tag)?.[1] ?? NaN);
    if (name && Number.isSafeInteger(rank)) ranks.set(name, rank);
  }
  return ranks;
}

/** Forme de l'ancien format à son rang. LibreOffice compte les autres depuis 2. */
export function ranked(shape: string, ranks: ReadonlyMap<string, number> | undefined): string {
  const rank = ranks?.get(NAMED.exec(shape)?.[1] ?? "");
  return rank === undefined ? shape : shape.replace(/ style="position:absolute;/, (at) => `${at}z-index:${rank + 2};`);
}

/** Toutes les formes d'une page écrites dans l'ancien format. */
function* strokesPlaced(xml: string, ranks?: ReadonlyMap<string, number>): Morceaux<string> {
  const parts: string[] = [];
  let from = 0;
  for (const s of balises(xml, "v:shape")) {
    parts.push(xml.slice(from, s.debut), ranked(placedStrokes(xml.slice(s.debut, s.fin)), ranks));
    from = s.fin;
    if (parts.length % 400 === 0) yield;
  }
  parts.push(xml.slice(from));
  return parts.join("");
}

const twips = (points: number) => Math.min(31_680, Math.max(144, Math.round(points * 20)));
/** Format d'une page du PDF ; Word n'accepte pas plus de 55 cm de côté. */
function section({ w, h }: { w: number; h: number }): string {
  const edge = twips(Math.min(28, w / 10, h / 10));
  return `<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="${twips(w)}" w:h="${twips(h)}"${w > h ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${edge}" w:right="${edge}" w:bottom="${edge}" w:left="${edge}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
}

/** Page du PDF : son format, et ses blocs de lignes de mots quand on les connaît. */
type PageSize = { w: number; h: number; blocks?: PlacedWord[][][] };

/**
 * Pages converties une à une par LibreOffice, réunies en un seul Word au format du PDF (tour 53). La version 7.4 du serveur
 * oublie le format des pages et les pose toutes sur la première. null si une page ne se lit pas.
 */
export const framedPages = (
  pages: Uint8Array[],
  sizes: PageSize[],
  ranks: (ReadonlyMap<string, number> | undefined)[] = [],
) => parMorceaux(everyPage(pages, sizes, ranks));

function* everyPage(
  pages: Uint8Array[],
  sizes: PageSize[],
  ranks: (ReadonlyMap<string, number> | undefined)[],
): Morceaux<Uint8Array | null> {
  const whole = openZip(pages[0]!);
  if (!whole[DOC] || !whole[RELS] || !whole[TYPES] || pages.length !== sizes.length) return null;
  const first = strFromU8(whole[DOC]);
  const bodies: string[] = [];
  const links: string[] = [];
  /** Une image reprise à chaque page (logo) n'est rangée qu'une fois. */
  const stored = new Map<string, string>();
  const kinds = new Set<string>();
  const fits: Fits = new Map();
  for (const name of Object.keys(whole)) if (name.startsWith("word/media/")) delete whole[name];
  let frames = 0;
  for (const [i, bytes] of pages.entries()) {
    yield;
    const files = openZip(bytes);
    if (!files[DOC] || !files[RELS]) return null;
    const xml = yield* sharedAnchors(
      yield* strokesPlaced(
        yield* framed(yield* joinedLetters(strFromU8(files[DOC])), sizes[i]!.blocks?.flat() ?? [], fits),
        ranks[i],
      ),
    );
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
