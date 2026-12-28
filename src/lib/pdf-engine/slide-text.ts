/**
 * AltairPDF, « PDF en PowerPoint » : zones de texte qui se modifient (chantier 20, tour 44). Règles pures.
 *
 * LibreOffice pose une zone par ligne, et une par case de tableau : corriger une phrase demandait de retoucher quatre zones,
 * et une facture en comptait deux cents. Les lignes d'un même texte sont ici réunies en paragraphes, et les tableaux tracés
 * deviennent de vrais tableaux. Les formes, les fonds et les images ne changent pas de place.
 */
import { strFromU8, strToU8 } from "fflate";
import { balises } from "@/lib/files/balises";
import { type Morceaux, parMorceaux, zipParMorceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { raisedLines } from "./office-place";
import { dotted, plainXml } from "./parse";
import type { GridCell, PlacedWord } from "./rows";
import { ruledTables, type Rule } from "./ruled";
import { closest, extentOf, placesOf, spacingOf, weigh, widthOf, wordEnds, type Fits, type Places } from "./font-fit";
import { alreadyNamed, fontOf } from "./font-names";
import { boxOf, joinLines } from "./word-layout";

const EMU = 12_700;
/** Zones de texte d'une page au plus : au-delà, c'est un plan ou une carte, rendue telle quelle. */
const MOST_BOXES = 4000;
/** Traits par sens au plus, comme `pageRules` : au-delà, c'est une trame, pas un tableau. */
const MOST_STROKES = 1500;
/**
 * Travail de relecture au plus pour toute la présentation. LibreOffice met un temps qui croît comme le carré des cases d'un
 * tableau (mesuré : 100 cases 0,2 s, 400 cases 3 s, 900 cases 15 s) : ce total, somme des carrés, vaut une demi-minute.
 */
const MOST_WORK = 2_000_000;

/** Puce ou numéro en tête d'une ligne : un nouveau paragraphe. */
const startsList = (text: string) => /^([•◦▪●○■□–—*·‣➢✓-]|\(?(\d{1,2}|[a-zA-Z])[.)])(\s|$)/.test(text);

/** Puces reprises comme de vraies puces ; un tiret peut être un signe moins, il reste du texte. */
const BULLET = /^[•◦▪●○■□‣➢✓·\uE000-\uF8FF]$/;
/** Puces de Symbol et de Wingdings, écrites hors des caractères ordinaires. */
const SYMBOLS: Record<string, string> = { "\uF0B7": "•", "\uF0A7": "▪", "\uF0D8": "➢", "\uF0FC": "✓" };
const isMarker = (text: string) => BULLET.test(text) || (text.length <= 5 && startsList(text));

/** Police à chasse fixe : du code, un relevé, un ticket ; et la puce « o » de Word, écrite en Courier. */
const FIXED = /<a:latin typeface="[^"]*(Courier|Mono|Consolas|Menlo|Typewriter)/i;

type Run = { props: string; text: string; size: number };
/** Une ligne de texte, faite d'une ou de plusieurs zones collées. */
type Line = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  size: number;
  runs: Run[];
  from: number[];
  head?: Head;
  /** Début du mot suivant de la même ligne du PDF, que LibreOffice a mis dans une autre zone. */
  next?: number;
};
/** Puce ou numéro posé à part, en retrait : `text` est le bord gauche du texte qui le suit. */
type Head = { run: Run; text: number };
type Stroke = Rule & { across: boolean; at0: number; look: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Bord gauche du texte, puce non comprise. */
const inner = (l: Line) => l.head?.text ?? l.x0;
const textOf = (l: Line) => (l.head ? `${l.head.run.text} ` : "") + l.runs.map((r) => r.text).join("");
const num = (s: string, re: RegExp) => Number(re.exec(s)?.[1] ?? NaN);

function boxAt(xml: string) {
  const frame = /<a:xfrm([^>]*)><a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(xml);
  if (!frame || /\b(rot|flipH|flipV)=/.test(frame[1]!)) return null;
  const [x, y, w, h] = frame.slice(2).map((v) => Number(v) / EMU) as [number, number, number, number];
  return { x0: x, y0: y, x1: x + w, y1: y + h };
}

/** Zone d'une seule ligne droite, telle que LibreOffice l'écrit ; null pour toute autre forme. */
function lineOf(xml: string, at: number): Line | null {
  if (!xml.includes('txBox="1"') || /<a:(fld|br|hlinkClick)\b|\bvert="/.test(xml)) return null;
  const box = boxAt(xml);
  if (!box || [...balises(xml, "a:p")].length !== 1) return null;
  const runs: Run[] = [];
  for (const r of balises(xml, "a:r")) {
    const body = r.contenu ?? "";
    const props = [...balises(body, "a:rPr")][0];
    const text = [...balises(body, "a:t")][0]?.contenu;
    if (!props || text == null) return null;
    runs.push({
      props: body.slice(props.debut, props.fin),
      text: dotted(plainXml(text)),
      size: num(props.attributs, /\bsz="(\d+)"/) / 100,
    });
  }
  if (!runs.some((r) => r.text.trim()) || runs.some((r) => !(r.size > 0))) return null;
  return { ...box, size: Math.max(...runs.map((r) => r.size)), runs, from: [at] };
}

/** Trait droit : une ligne, ou l'aplat très mince que Word dessine à sa place. */
function strokeOf(xml: string, at0: number): Stroke | null {
  if (xml.includes("<a:t>")) return null;
  const b = boxAt(xml);
  if (!b) return null;
  const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
  const line = xml.includes('prst="line"');
  if (!(line ? Math.min(w, h) < 0.1 : Math.min(w, h) <= 1.6) || Math.max(w, h) < 4) return null;
  const across = w > h;
  const color = /<a:srgbClr val="([0-9A-Fa-f]{6})"/.exec(xml)?.[1] ?? "000000";
  const thick = line ? num(xml, /<a:ln w="(\d+)"/) || 6350 : Math.max(3175, Math.round(Math.min(w, h) * EMU));
  const look = `w="${thick}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
  return across
    ? { at: (b.y0 + b.y1) / 2, from: b.x0, to: b.x1, across, at0, look }
    : { at: (b.x0 + b.x1) / 2, from: b.y0, to: b.y1, across, at0, look };
}

/** Morceaux d'une même ligne, coupés à un changement de police : « 25 m », « 2 », « par jour ». */
function wholeLines(lines: Line[], down: Rule[]): Line[] {
  const out: Line[] = [];
  /** Puce ou numéro seul, puis son texte sur la même ligne, sans trait de tableau entre les deux. */
  const headOf = (mark: Line, l: Line): Run | null => {
    const text = textOf(mark).trim();
    const shift = l.x0 - mark.x0;
    const round = text === "o" && FIXED.test(mark.runs[0]!.props);
    if (mark.head || mark.runs.length > 1 || !(round || isMarker(text))) return null;
    if (shift < (/^[–—*-]$/.test(text) ? (/^\s*\d/.test(textOf(l)) ? 0.9 : 0.6) : 0.4) * l.size || shift > 4 * l.size)
      return null;
    const middle = (l.y0 + l.y1) / 2;
    if (middle < mark.y0 || middle > mark.y1) return null;
    if (down.some((d) => d.at > mark.x0 && d.at < l.x0 + 1 && d.from < middle && d.to > middle)) return null;
    return { ...mark.runs[0]!, text };
  };
  const endsWithSpace = (l: Line) => /\s/.test(l.runs.at(-1)!.text.slice(-1));
  const startsWithSpace = (l: Line) => /\s/.test(l.runs[0]!.text.slice(0, 1));
  for (const l of lines) {
    const last = out.at(-1);
    const run = last && headOf(last, l);
    if (last && run) {
      Object.assign(last, l, { x0: last.x0, head: { run, text: l.x0 }, from: [...last.from, ...l.from] });
      continue;
    }
    const [small, big] = last && last.size < l.size ? [last, l] : [l, last];
    const gap = last ? l.x0 - last.x1 : Infinity;
    // La même ligne du PDF continue : une espace large ne la coupe pas, un trait de tableau si. Les points de conduite d'un
    // sommaire ou d'un formulaire sont espacés, mais d'un seul tenant.
    const dots = !!last && /^[.\s]+$/.test(textOf(l));
    // Le mot suivant du PDF : une espace les sépare, si mince soit-elle.
    const follows = !!last && Math.abs((last.next ?? Infinity) - l.x0) < 1.5;
    const goesOn =
      !!last &&
      (dots ? /\.\s*$/.test(textOf(last)) || last.next !== undefined : follows) &&
      gap > 0 &&
      gap < (dots ? 3 : 1) * big!.size &&
      !down.some((d) => d.at > last.x1 - 1 && d.at < l.x0 + 1 && d.from < l.y1 && d.to > l.y0);
    const level = last ? Math.min(last.y1, l.y1) - Math.max(last.y0, l.y0) : 0;
    // Lettrine : la ligne qui la suit garde sa taille.
    const dropCap = small!.size < 0.8 * (big?.size ?? 0) && textOf(small!).trim().length > 20;
    if (
      !last ||
      !big ||
      (Math.abs(gap) > 0.35 * big.size && !goesOn) ||
      level < 0.6 * (small.y1 - small.y0) ||
      dropCap
    ) {
      out.push({ ...l, runs: [...l.runs], from: [...l.from] });
      continue;
    }
    const lifted = small.size < 0.8 * big.size && small.y1 < big.y1 - 0.2 * big.size;
    const lift = (x: Line): Run[] =>
      lifted && x === small && !x.runs.some((r) => r.props.includes("baseline="))
        ? x.runs.map((r) => ({
            ...r,
            size: big.size,
            props: r.props.replace(/\bsz="\d+"/, `baseline="30000" sz="${Math.round(big.size * 100)}"`),
          }))
        : x.runs;
    // Complétée sur place : recopier la ligne à chaque morceau prenait un temps fou sur des milliers de morceaux.
    const spaced = (follows || gap > 0.15 * big.size) && !endsWithSpace(last) && !startsWithSpace(l);
    const runs = lift(last);
    if (spaced) runs[runs.length - 1] = { ...runs.at(-1)!, text: `${runs.at(-1)!.text} ` };
    runs.push(...lift(l));
    last.from.push(...l.from);
    Object.assign(last, {
      runs,
      x1: Math.max(last.x1, l.x1),
      next: l.next,
      y0: big.y0,
      y1: big.y1,
      size: big.size,
    });
  }
  return out;
}

const merged = (runs: Run[]) => {
  const out: Run[] = [];
  for (const r of runs) {
    const last = out.at(-1);
    if (last?.props === r.props) last.text += r.text;
    else if (r.text) out.push({ ...r });
  }
  return out;
};
const runsXml = (runs: Run[]) =>
  merged(runs)
    .map((r) => `<a:r>${r.props}<a:t>${esc(r.text)}</a:t></a:r>`)
    .join("");

/** Lignes d'un même texte, mises bout à bout. */
function flowed(lines: Line[], justified = false): Run[] {
  const runs: Run[] = [];
  for (const l of lines) {
    const last = runs.at(-1);
    // Texte justifié : LibreOffice double les espaces pour l'étirer ; PowerPoint l'étire lui-même.
    const own = l.runs.map((r) => ({ ...r, text: justified ? r.text.replace(/ {2,}/g, " ") : r.text }));
    if (last) {
      const j = joinLines(last.text.trimEnd(), own[0]!.text.trimStart());
      last.text = j.before + j.glue;
      own[0]!.text = own[0]!.text.trimStart();
    }
    runs.push(...own);
  }
  return runs;
}

/** Un changement de police au milieu d'une phrase perdait l'espace qui l'accompagne : « De animaalchimique ». */
function respaced(l: Line, places: Places): void {
  if (l.runs.length < 2) return;
  const said = l.runs.map((r) => r.text).join("");
  if (said.length > 1_000) return;
  let ends: Set<number> | undefined;
  let n = 0;
  l.runs.slice(0, -1).forEach((r, i) => {
    n += r.text.replace(/\s+/g, "").length;
    if (!n || /\s$/.test(r.text) || /^\s/.test(l.runs[i + 1]!.text) || !l.runs[i + 1]!.text) return;
    ends ??= wordEnds(places, l.x0, l.y0, l.size, said);
    if (ends.has(n)) r.text += " ";
  });
}

/** Zones de LibreOffice, à la largeur de sa police de secours : la vraie fin de chaque texte vient du PDF. */
function trueEnds(lines: Line[], places: Places): void {
  for (const l of lines) {
    respaced(l, places);
    const real = extentOf(places, l.x0, l.y0, l.size, l.runs.map((r) => r.text).join(""));
    if (real) Object.assign(l, { x1: real.x1, next: real.next });
  }
}

/** Zone laissée seule : ses espaces retrouvées, et au moindre écart de police son dernier mot ne passe plus dessous. */
function oneLine(xml: string, l: Line): string {
  let out = "";
  let from = 0;
  let i = 0;
  for (const t of balises(xml, "a:t")) {
    const said = l.runs[i++]?.text;
    if (said === undefined || said === plainXml(t.contenu ?? "")) continue;
    out += `${xml.slice(from, t.debut)}<a:t>${esc(said)}</a:t>`;
    from = t.fin;
  }
  return (out + xml.slice(from)).replace(/<a:bodyPr(?![^>]* wrap=)/, '<a:bodyPr wrap="none"');
}

/** Une ligne de la page, telle que le PDF la place. */
type Extent = { x0: number; x1: number; y0: number; y1: number };

/** LibreOffice annonce la largeur des lettres dans sa police, sans l'étirement d'un texte justifié : la vraie vient du PDF. */
function trueWidths(lines: Line[], page: Extent[]): void {
  const at = new Map<number, Extent[]>();
  for (const e of page) at.set(Math.round(e.y0 / 10), [...(at.get(Math.round(e.y0 / 10)) ?? []), e].slice(0, 200));
  for (const l of lines) {
    const row = Math.round(l.y0 / 10);
    const real = [row - 1, row, row + 1]
      .flatMap((k) => at.get(k) ?? [])
      .find(
        (e) =>
          Math.min(Math.abs(e.x0 - l.x0), Math.abs(e.x0 - inner(l))) < 1.5 &&
          Math.min(e.y1, l.y1) - Math.max(e.y0, l.y0) > 0.6 * (l.y1 - l.y0) &&
          Math.abs(e.x1 - l.x1) < 0.15 * (l.x1 - l.x0),
      );
    if (real) l.x1 = real.x1;
  }
}

type Block = { lines: Line[]; align: "l" | "ctr"; pitch: number };
/** Lignes l'une sous l'autre, même taille, même bord ou même milieu, à intervalle régulier. */
function blocksOf(lines: Line[]): Block[] {
  const out: Block[] = [];
  const middle = (l: Line) => (l.x0 + l.x1) / 2;
  for (const l of lines) {
    const fits = out.findLast((b) => {
      const last = b.lines.at(-1)!;
      const pitch = l.y0 - last.y0;
      if (Math.abs(last.size - l.size) > 0.3 || pitch < 0.9 * l.size || pitch > 1.75 * l.size) return false;
      if (b.lines.length > 1 && Math.abs(pitch - b.pitch) > 0.08 * l.size) return false;
      const left = Math.abs(b.lines[0]!.x0 - l.x0) < 1.5 || Math.abs(inner(last) - inner(l)) < 1.5;
      const center = !last.head && !l.head && Math.abs(middle(last) - middle(l)) < 1.5;
      return b.lines.length > 1 ? (b.align === "l" ? left : center) : left || center;
    });
    const last = fits?.lines.at(-1);
    if (!fits || !last) {
      out.push({ lines: [l], align: "l", pitch: 0 });
      continue;
    }
    if (fits.lines.length === 1) {
      const left = Math.abs(last.x0 - l.x0) < 1.5 || Math.abs(inner(last) - inner(l)) < 1.5;
      fits.align = left ? "l" : "ctr";
      fits.pitch = l.y0 - last.y0;
    }
    fits.lines.push(l);
  }
  return out;
}

/** Largeur du premier mot d'une ligne. */
const firstWord = (l: Line) => {
  const text = textOf(l).trim();
  return (text.split(" ")[0]!.length / Math.max(1, text.length)) * (l.x1 - l.x0);
};

/** Une phrase continue à la ligne quand le premier mot de la suivante n'y tenait pas. */
function paragraphsOf(b: Block): Line[][] {
  const left = Math.min(...b.lines.map((l) => l.x0));
  const right = Math.max(...b.lines.map((l) => l.x1));
  const width = right - left;
  const out: Line[][] = [];
  b.lines.forEach((l, i) => {
    const prev = b.lines[i - 1];
    const text = textOf(l).trim();
    const word = firstWord(l);
    const room = !prev ? Infinity : b.align === "l" ? right - prev.x1 : width - (prev.x1 - prev.x0);
    const apart = prev && b.align === "l" && Math.abs(inner(prev) - l.x0) >= 1.5;
    // Après un point, une majuscule qui tenait sur la ligne du dessus ouvre un paragraphe.
    const ends = prev && /[.?!:]$/.test(textOf(prev).trim()) && /^[\p{Lu}\d]/u.test(text);
    // Chasse fixe : chaque ligne compte.
    const fixed = l.runs.some((r) => FIXED.test(r.props));
    if (!prev || apart || fixed || room > word + (ends ? 0.02 : 0.06) * width || startsList(text)) out.push([l]);
    else out.at(-1)!.push(l);
  });
  return out;
}

const emu = (pt: number) => Math.round(pt * EMU);

/** Un paragraphe ; une puce ou un numéro garde son retrait, et la puce se prolonge à la ligne suivante quand on écrit. */
function paraXml(lines: Line[], x0: number, algn: string, spacing: string): string {
  const { head, size } = lines[0]!;
  const runs = flowed(lines, algn === "just");
  const text = algn !== "ctr" && algn !== "r" ? inner(lines[0]!) - x0 : 0;
  if (!head)
    return `<a:p><a:pPr marL="${text > 1.5 ? emu(text) : 0}" indent="0" algn="${algn}">${spacing}</a:pPr>${runsXml(runs)}</a:p>`;
  const place = `marL="${emu(text)}" indent="${emu(lines[0]!.x0 - head.text)}" algn="${algn}"`;
  const mark = head.run.text;
  if (!BULLET.test(mark) && mark !== "o")
    return `<a:p><a:pPr ${place}>${spacing}</a:pPr>${runsXml([{ ...head.run, text: `${mark}\t` }, ...runs])}</a:p>`;
  const char = SYMBOLS[mark] ?? mark;
  const color = [...balises(head.run.props, "a:solidFill")][0]?.contenu;
  const font = char === mark ? /<a:latin typeface="([^"]*)"/.exec(head.run.props)?.[1] : "Arial";
  const share = Math.min(400_000, Math.max(25_000, Math.round((head.run.size / size) * 100) * 1000));
  const look = `${color ? `<a:buClr>${color}</a:buClr>` : ""}<a:buSzPct val="${share}"/>${font ? `<a:buFont typeface="${font}"/>` : ""}`;
  return `<a:p><a:pPr ${place}>${spacing}${look}<a:buChar char="${esc(char)}"/></a:pPr>${runsXml(runs)}</a:p>`;
}

/** Largeur d'une ligne dans la police qu'Office lui donnera ; null si l'on ne la connaît pas. */
function ownWidth(l: Line): number | null {
  let width = 0;
  for (const [i, r] of l.runs.entries()) {
    const family = /<a:latin typeface="([^"]*)"/.exec(r.props)?.[1] ?? "";
    const text = i === l.runs.length - 1 ? r.text.trimEnd() : r.text;
    const w = widthOf(family, [{ text, bold: / b="1"/.test(r.props), italic: / i="1"/.test(r.props) }]);
    if (w === null) return null;
    const lettered = (num(r.props, /^<a:rPr[^>]* spc="(-?\d+)"/) || 0) / 100;
    // Un exposant s'écrit aux deux tiers de la taille.
    width += w * r.size * (r.props.includes('baseline="') ? 0.66 : 1) + lettered * text.length;
  }
  return width;
}

/**
 * Texte qui se suit : chaque ligne du PDF doit tenir dans la zone, sinon Office en fait une de plus, posée sur le texte
 * d'en dessous. Resserrement de toutes les lettres, en points ; 0 si tout tient, ou si la police n'est pas connue.
 */
function tighter(lines: Line[], room: number): number {
  let by = 0;
  for (const l of lines) {
    const own = ownWidth(l);
    if (own === null) return 0;
    const letters = textOf(l).trimEnd().length;
    by = Math.max(by, Math.min((own - room) / letters, 0.05 * l.size));
  }
  return by;
}
const tightened = (lines: Line[], by: number): Line[] =>
  by < 0.005
    ? lines
    : lines.map((l) => ({
        ...l,
        runs: l.runs.map((r) => {
          const spc = (num(r.props, /^<a:rPr[^>]* spc="(-?\d+)"/) || 0) - Math.ceil(by * 100);
          return {
            ...r,
            props: r.props.replace(/^<a:rPr[^>]*/, (t) =>
              t.replace(/ spc="-?\d+"/, "").replace("<a:rPr", `<a:rPr spc="${spc}"`),
            ),
          };
        }),
      }));

function blockXml(b: Block, id: number): string {
  const x0 = Math.min(...b.lines.map((l) => l.x0));
  const x1 = Math.max(...b.lines.map((l) => l.x1));
  const [first, last] = [b.lines[0]!, b.lines.at(-1)!];
  // Une hauteur de ligne fixe place le blanc au-dessus du texte : la zone remonte d'autant.
  const y0 = first.y0 - Math.max(0, b.pitch - (first.y1 - first.y0));
  const parts = paragraphsOf(b);
  const right = Math.max(...b.lines.map((l) => l.x1));
  // Texte justifié : toutes ses lignes, sauf la dernière, finissent au même bord.
  const flush = (p: Line[]) => b.align === "l" && p.length > 2 && p.slice(0, -1).every((l) => right - l.x1 < 1);
  // Un peu de largeur en plus, sans que le mot suivant d'aucune ligne n'y tienne : une police un rien plus large ne renvoie
  // pas le dernier mot en dessous.
  const next = parts.flatMap((p) =>
    p
      .slice(1)
      .map(
        (l, i) => p[i]!.x1 - p[i]!.x0 + 0.25 * l.size + firstWord(l) - (b.align === "l" ? right - p[i]!.x0 : x1 - x0),
      ),
  );
  const spare = parts.some(flush) ? 1 : Math.max(1, Math.min(first.size, ...next.map((v) => v / 2)));
  const [x, w] = b.align === "l" ? [x0, x1 - x0 + spare] : [x0 - spare / 2, x1 - x0 + spare];
  const wrap = parts.every((p) => p.length === 1) ? "none" : "square";
  // Un texte justifié ne se resserre pas de lui-même.
  const fitted = parts.map((p) => {
    const room = w - (b.align === "l" ? inner(p[0]!) - x0 : 0);
    return p.length > 1 ? tightened(p, tighter(p, room)) : p;
  });
  const paras = fitted
    .map((p) =>
      paraXml(p, x0, flush(p) ? "just" : b.align, `<a:lnSpc><a:spcPts val="${Math.round(b.pitch * 100)}"/></a:lnSpc>`),
    )
    .join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Texte ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y0)}"/><a:ext cx="${emu(w)}" cy="${emu(last.y1 - y0)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${wrap}" lIns="0" rIns="0" tIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr>${paras}</p:txBody></p:sp>`;
}

type Grid = ReturnType<typeof ruledTables>[number];

function tableXml(g: Grid, lines: Map<PlacedWord, Line>, strokes: Stroke[], id: number): string | null {
  const cols = g.xs.length - 1;
  const near = 2;
  const known = { across: new Map<number, Stroke[]>(), down: new Map<number, Stroke[]>() };
  const border = (tag: string, across: boolean, at: number, middle: number) => {
    const seen = across ? known.across : known.down;
    let close = seen.get(at);
    if (!close) seen.set(at, (close = strokes.filter((k) => k.across === across && Math.abs(k.at - at) <= near)));
    const s = close.find((k) => k.from <= middle && k.to >= middle);
    return s ? `<a:${tag} ${s.look}</a:${tag}>` : `<a:${tag} w="0"><a:noFill/></a:${tag}>`;
  };
  const rows: string[] = [];
  for (const [r, row] of g.rows.entries()) {
    const cells: string[] = [];
    const starts = new Map(row.cells.map((c) => [c.col, c]));
    for (let col = 0; col < cols;) {
      const c: GridCell | undefined = starts.get(col);
      const span = c?.span ?? 1;
      const [x0, x1] = [g.xs[col]!, g.xs[col + span]!];
      let down = 1;
      while (c?.start && g.rows[r + down]?.cells.some((n) => n.col === col && !n.start)) down++;
      const y1 = g.rows[r + down - 1]!.y1;
      const own = (c?.words ?? []).map((w) => lines.get(w)!).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
      // Un texte qui déborde de sa case serait coupé ou replié autrement : la page reste telle quelle.
      if (own.some((l) => l.x0 < x0 - 1 || l.x1 > x1 + 1)) return null;
      const block = blocksOf(own);
      const [left, right] = [Math.min(...own.map((l) => l.x0)) - x0, x1 - Math.max(...own.map((l) => l.x1))];
      const algn = own.some((l) => l.head)
        ? "l"
        : own.length && Math.abs(left - right) < 2 && left > 6
          ? "ctr"
          : right < left / 2
            ? "r"
            : "l";
      const tall = block[0]?.pitch ?? 0;
      const spacing = tall
        ? `<a:lnSpc><a:spcPts val="${Math.round(tall * 100)}"/></a:lnSpc>`
        : '<a:lnSpc><a:spcPct val="100000"/></a:lnSpc>';
      const paras = block
        .flatMap(paragraphsOf)
        .map((p) => paraXml(p, Math.min(...own.map((l) => l.x0)), algn, spacing))
        .join("");
      const top = own.length ? Math.max(0, own[0]!.y0 - row.y0) : 0;
      const [mid, height] = [(x0 + x1) / 2, (row.y0 + row.y1) / 2];
      const props = `<a:tcPr marL="${algn === "l" && own.length ? emu(Math.max(0, left)) : 0}" marR="${algn === "r" ? emu(Math.max(0, right)) : 0}" marT="${emu(top)}" marB="0" anchor="t">${border("lnL", false, x0, height)}${border("lnR", false, x1, height)}${border("lnT", true, row.y0, mid)}${border("lnB", true, y1, mid)}<a:noFill/></a:tcPr>`;
      // Case vide : une taille minuscule, sinon PowerPoint agrandit la ligne pour y loger du 18 points.
      const body = `<a:txBody><a:bodyPr/><a:lstStyle/>${paras || '<a:p><a:endParaRPr sz="100"/></a:p>'}</a:txBody>`;
      const vertical = c && !c.start ? ' vMerge="1"' : down > 1 ? ` rowSpan="${down}"` : "";
      cells.push(`<a:tc${span > 1 ? ` gridSpan="${span}"` : ""}${vertical}>${body}${props}</a:tc>`);
      for (let k = 1; k < span; k++)
        cells.push(
          `<a:tc hMerge="1"${vertical}><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr sz="100"/></a:p></a:txBody><a:tcPr/></a:tc>`,
        );
      col += span;
    }
    rows.push(`<a:tr h="${emu(row.y1 - row.y0)}">${cells.join("")}</a:tr>`);
  }
  const grid = g.xs
    .slice(1)
    .map((x, i) => `<a:gridCol w="${emu(x - g.xs[i]!)}"/>`)
    .join("");
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Tableau ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${emu(g.xs[0]!)}" y="${emu(g.y0)}"/><a:ext cx="${emu(g.xs.at(-1)! - g.xs[0]!)}" cy="${emu(g.y1 - g.y0)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid>${grid}</a:tblGrid>${rows.join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

/**
 * Une diapositive : ses lignes réunies en paragraphes, ses tableaux tracés en vrais tableaux. `room` : travail de
 * relecture encore permis ; une diapositive dont les tableaux en demandent davantage est rendue telle quelle.
 */
export function editableSlide(
  xml: string,
  room = MOST_WORK,
  page: PlacedWord[][] = [],
): { xml: string; tables: number; merged: number; work: number; left?: boolean } {
  const same = { xml, tables: 0, merged: 0, work: 0 };
  const shapes = [...balises(xml, "p:sp")];
  // Formes groupées ou tournées ensemble : leurs positions ne sont pas celles de la page.
  if (shapes.length > MOST_BOXES || xml.includes("<p:grpSp>")) return same;
  const raw = shapes.map((s) => xml.slice(s.debut, s.fin));
  const strokes = raw.flatMap((s, i) => strokeOf(s, i) ?? []);
  const down = strokes.filter((s) => !s.across);
  // Page couverte de traits : c'est un plan, aucune puce n'y est cherchée.
  const zones = raw.flatMap((s, i) => lineOf(s, i) ?? []);
  trueEnds(zones, placesOf(page));
  const lines = wholeLines(zones, down.length <= MOST_STROKES ? down : [{ at: 0, from: -Infinity, to: Infinity }]);
  trueWidths(lines, page.map(boxOf));
  let id = Math.max(0, ...[...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => Number(m[1])));
  const gone = new Set<number>();
  const added = new Map<number, string>();
  const put = (what: string, from: number[]) => {
    for (const i of from) gone.add(i);
    const last = Math.max(...from);
    added.set(last, (added.get(last) ?? "") + what);
  };

  const words = new Map(
    lines.map((l) => [{ x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1, text: textOf(l).trim() || "·" }, l] as const),
  );
  const rules = { across: strokes.filter((s) => s.across), down };
  const held = new Set<Line>();
  let [tables, work] = [0, 0];
  const ruled = rules.down.length > 0 && Math.max(rules.down.length, rules.across.length) <= MOST_STROKES;
  for (const g of ruled ? ruledTables([...words.keys()], rules) : []) {
    work += (g.rows.length * (g.xs.length - 1)) ** 2;
    if (work > room) return { ...same, left: true };
    const inside = (s: Stroke) => {
      const [along, thick] = s.across
        ? [
            [g.xs[0]!, g.xs.at(-1)!],
            [g.y0, g.y1],
          ]
        : [
            [g.y0, g.y1],
            [g.xs[0]!, g.xs.at(-1)!],
          ];
      return s.from >= along[0]! - 2 && s.to <= along[1]! + 2 && s.at >= thick[0]! - 2 && s.at <= thick[1]! + 2;
    };
    const own = [...g.words].map((w) => words.get(w)!);
    const table = tableXml(g, words, strokes, id + 1);
    if (!table) continue;
    id++;
    tables++;
    for (const l of own) held.add(l);
    put(table, [...own.flatMap((l) => l.from), ...strokes.filter(inside).map((s) => s.at0)]);
  }
  let count = 0;
  for (const b of blocksOf(lines.filter((l) => !held.has(l)))) {
    const from = b.lines.flatMap((l) => l.from);
    if (from.length < 2) continue;
    if (b.lines.length === 1) b.pitch = b.lines[0]!.y1 - b.lines[0]!.y0;
    put(blockXml(b, ++id), from);
    count += from.length;
  }
  for (const l of zones) if (!gone.has(l.from[0]!)) raw[l.from[0]!] = oneLine(raw[l.from[0]!]!, l);
  if (!zones.length) return same;
  let out = "";
  let at = 0;
  shapes.forEach((s, i) => {
    out += xml.slice(at, s.debut) + (gone.has(i) ? "" : raw[i]!) + (added.get(i) ?? "");
    at = s.fin;
  });
  return { xml: out + xml.slice(at), tables, merged: count, work };
}

/**
 * Polices nommées comme dans Office : « Inter-Regular » ou « NimbusRoman-Italic » ne s'y trouvent pas, le texte était
 * montré dans une police de secours et perdait son italique. Règle pure.
 */
export function officeFonts(xml: string, fits: Fits = new Map()): string {
  let out = "";
  let from = 0;
  for (const r of balises(xml, "a:rPr")) {
    const props = xml.slice(r.debut, r.fin);
    const name = plainXml(/<a:latin typeface="([^"]*)"/.exec(props)?.[1] ?? "");
    if (!name || alreadyNamed(name)) continue;
    const { bold, italic, font: spelled } = fontOf(name);
    const font = closest(name, fits) ?? spelled;
    const spacing = Math.round(spacingOf(name, fits) * num(props, /^<a:rPr[^>]* sz="(\d+)"/)) || 0;
    const flags =
      (bold && !/^<a:rPr[^>]* b=/.test(props) ? ' b="1"' : "") +
      (italic && !/^<a:rPr[^>]* i=/.test(props) ? ' i="1"' : "");
    const named = props
      .replace(/(<a:(?:latin|ea|cs) typeface=")([^"]*)"/g, (all, tag: string, given: string) =>
        plainXml(given) === name ? `${tag}${esc(font).replace(/"/g, "&quot;")}"` : all,
      )
      .replace(/^<a:rPr[^>]*/, (tag) => {
        const open = tag.replace("<a:rPr", `<a:rPr${flags}`);
        if (!spacing) return open;
        return `${open.replace(/ spc="-?\d+"/, "").replace("<a:rPr", `<a:rPr spc="${spacing}"`)}`;
      });
    if (named === props) continue;
    out += xml.slice(from, r.debut) + named;
    from = r.fin;
  }
  return from ? out + xml.slice(from) : xml;
}

/** Polices d'une diapositive, mesurées avant d'être renommées. */
function weighSlide(xml: string, page: PlacedWord[][], fits: Fits): void {
  const places = placesOf(page);
  const shapes = [...balises(xml, "p:sp")];
  if (shapes.length > MOST_BOXES) return;
  for (const [i, s] of shapes.entries()) {
    const l = lineOf(xml.slice(s.debut, s.fin), i);
    const names = new Set(l?.runs.map((r) => plainXml(/<a:latin typeface="([^"]*)"/.exec(r.props)?.[1] ?? "")));
    if (!l || names.size !== 1 || l.runs.some((r) => r.size !== l.size)) continue;
    const runs = l.runs.map((r) => ({
      text: r.text,
      bold: /^<a:rPr[^>]* b="1"/.test(r.props),
      italic: /^<a:rPr[^>]* i="1"/.test(r.props),
    }));
    weigh({ name: [...names][0]!, size: l.size, x: l.x0, y: l.y0, runs }, places, fits);
  }
}

/**
 * Signe de commande, invisible dans le PDF, que LibreOffice écrit en toutes lettres : « _x0003_ » se lirait sur la diapositive.
 * Une police abîmée s'en sert souvent d'espace : il en devient une.
 */
const HIDDEN = /_x00(?:0[0-8BCEF]|1[0-9A-F]|7F)_/gi;

/** Présentation entière, une diapositive à la fois. null si rien n'y était à réunir ; `left` : diapositives trop chargées. */
export const editableSlides = (file: Uint8Array, pages: PlacedWord[][][] = []) => parMorceaux(everySlide(file, pages));

function* everySlide(
  file: Uint8Array,
  pages: PlacedWord[][][],
): Morceaux<{ file: Uint8Array; tables: number; left: number } | null> {
  const files = openZip(file);
  const fits: Fits = new Map();
  let [tables, work, left, changed] = [0, 0, 0, false];
  for (const name of Object.keys(files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
    yield;
    const given = strFromU8(files[name]!);
    const page = pages[Number(/\d+/.exec(name)![0]) - 1] ?? [];
    const raised = raisedLines(given.replace(HIDDEN, " "));
    weighSlide(raised, page, fits);
    const placed = officeFonts(raised, fits);
    const slide = editableSlide(placed, MOST_WORK - work, page);
    if (slide.left) left++;
    if (slide.xml === given) continue;
    changed = true;
    tables += slide.tables;
    work += slide.work;
    files[name] = strToU8(slide.xml);
  }
  return changed ? { file: yield* zipParMorceaux(files), tables, left } : null;
}
