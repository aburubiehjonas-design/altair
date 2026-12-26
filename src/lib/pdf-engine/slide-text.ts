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
import { plainXml } from "./parse";
import type { GridCell, PlacedWord } from "./rows";
import { ruledTables, type Rule } from "./ruled";
import { joinLines } from "./word-layout";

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

type Run = { props: string; text: string; size: number };
/** Une ligne de texte, faite d'une ou de plusieurs zones collées. */
type Line = { x0: number; y0: number; x1: number; y1: number; size: number; runs: Run[]; from: number[] };
type Stroke = Rule & { across: boolean; at0: number; look: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textOf = (l: Line) => l.runs.map((r) => r.text).join("");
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
      text: plainXml(text),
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
function wholeLines(lines: Line[]): Line[] {
  const out: Line[] = [];
  const endsWithSpace = (l: Line) => /\s/.test(l.runs.at(-1)!.text.slice(-1));
  const startsWithSpace = (l: Line) => /\s/.test(l.runs[0]!.text.slice(0, 1));
  for (const l of lines) {
    const last = out.at(-1);
    const [small, big] = last && last.size < l.size ? [last, l] : [l, last];
    const gap = last ? l.x0 - last.x1 : Infinity;
    const level = last ? Math.min(last.y1, l.y1) - Math.max(last.y0, l.y0) : 0;
    if (!last || !big || Math.abs(gap) > 0.35 * big.size || level < 0.6 * (small.y1 - small.y0)) {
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
    const spaced = gap > 0.15 * big.size && !endsWithSpace(last) && !startsWithSpace(l);
    const runs = lift(last);
    if (spaced) runs[runs.length - 1] = { ...runs.at(-1)!, text: `${runs.at(-1)!.text} ` };
    runs.push(...lift(l));
    last.from.push(...l.from);
    Object.assign(last, {
      runs,
      x1: Math.max(last.x1, l.x1),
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
function flowed(lines: Line[]): Run[] {
  const runs: Run[] = [];
  for (const l of lines) {
    const [last, next] = [runs.at(-1), l.runs[0]!];
    const own = l.runs.map((r) => ({ ...r }));
    if (last) {
      const j = joinLines(last.text.trimEnd(), next.text.trimStart());
      last.text = j.before + j.glue;
      own[0]!.text = next.text.trimStart();
    }
    runs.push(...own);
  }
  return runs;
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
      const left = Math.abs(last.x0 - l.x0) < 1.5;
      const center = Math.abs(middle(last) - middle(l)) < 1.5;
      return b.lines.length > 1 ? (b.align === "l" ? left : center) : left || center;
    });
    const last = fits?.lines.at(-1);
    if (!fits || !last) {
      out.push({ lines: [l], align: "l", pitch: 0 });
      continue;
    }
    if (fits.lines.length === 1) {
      fits.align = Math.abs(last.x0 - l.x0) < 1.5 ? "l" : "ctr";
      fits.pitch = l.y0 - last.y0;
    }
    fits.lines.push(l);
  }
  return out;
}

/** Une phrase continue à la ligne quand le premier mot de la suivante n'y tenait pas. */
function paragraphsOf(b: Block): Line[][] {
  const left = Math.min(...b.lines.map((l) => l.x0));
  const width = Math.max(...b.lines.map((l) => l.x1)) - left;
  const out: Line[][] = [];
  b.lines.forEach((l, i) => {
    const prev = b.lines[i - 1];
    const text = textOf(l).trim();
    const word = (text.split(" ")[0]!.length / Math.max(1, text.length)) * (l.x1 - l.x0);
    const room = prev ? width - (prev.x1 - prev.x0) : Infinity;
    if (!prev || room > word + 0.06 * width || startsList(text)) out.push([l]);
    else out.at(-1)!.push(l);
  });
  return out;
}

const emu = (pt: number) => Math.round(pt * EMU);

function blockXml(b: Block, id: number): string {
  const x0 = Math.min(...b.lines.map((l) => l.x0));
  const x1 = Math.max(...b.lines.map((l) => l.x1));
  const [first, last] = [b.lines[0]!, b.lines.at(-1)!];
  // Une hauteur de ligne fixe place le blanc au-dessus du texte : la zone remonte d'autant.
  const y0 = first.y0 - Math.max(0, b.pitch - (first.y1 - first.y0));
  // Un rien de largeur en plus : le dernier mot de la ligne la plus longue ne passe pas en dessous.
  const spare = 1;
  const [x, w] = b.align === "l" ? [x0, x1 - x0 + spare] : [x0 - spare / 2, x1 - x0 + spare];
  const parts = paragraphsOf(b);
  const wrap = parts.every((p) => p.length === 1) ? "none" : "square";
  const paras = parts
    .map(
      (p) =>
        `<a:p><a:pPr algn="${b.align}"><a:lnSpc><a:spcPts val="${Math.round(b.pitch * 100)}"/></a:lnSpc></a:pPr>${runsXml(flowed(p))}</a:p>`,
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
      const algn = own.length && Math.abs(left - right) < 2 && left > 6 ? "ctr" : right < left / 2 ? "r" : "l";
      const tall = block[0]?.pitch ?? 0;
      const spacing = tall
        ? `<a:lnSpc><a:spcPts val="${Math.round(tall * 100)}"/></a:lnSpc>`
        : '<a:lnSpc><a:spcPct val="100000"/></a:lnSpc>';
      const paras = block
        .flatMap(paragraphsOf)
        .map((p) => `<a:p><a:pPr algn="${algn}">${spacing}</a:pPr>${runsXml(flowed(p))}</a:p>`)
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
): { xml: string; tables: number; merged: number; work: number; left?: boolean } {
  const same = { xml, tables: 0, merged: 0, work: 0 };
  const shapes = [...balises(xml, "p:sp")];
  // Formes groupées ou tournées ensemble : leurs positions ne sont pas celles de la page.
  if (shapes.length > MOST_BOXES || xml.includes("<p:grpSp>")) return same;
  const raw = shapes.map((s) => xml.slice(s.debut, s.fin));
  const lines = wholeLines(raw.flatMap((s, i) => lineOf(s, i) ?? []));
  const strokes = raw.flatMap((s, i) => strokeOf(s, i) ?? []);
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
  const rules = { across: strokes.filter((s) => s.across), down: strokes.filter((s) => !s.across) };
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
  if (!added.size) return same;
  let out = "";
  let at = 0;
  shapes.forEach((s, i) => {
    out += xml.slice(at, s.debut) + (gone.has(i) ? "" : raw[i]!) + (added.get(i) ?? "");
    at = s.fin;
  });
  return { xml: out + xml.slice(at), tables, merged: count, work };
}

/** Présentation entière, une diapositive à la fois. null si rien n'y était à réunir ; `left` : diapositives trop chargées. */
export const editableSlides = (file: Uint8Array) => parMorceaux(everySlide(file));

function* everySlide(file: Uint8Array): Morceaux<{ file: Uint8Array; tables: number; left: number } | null> {
  const files = openZip(file);
  let [tables, merged, work, left, moved] = [0, 0, 0, 0, 0];
  for (const name of Object.keys(files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))) {
    yield;
    const given = strFromU8(files[name]!);
    const placed = raisedLines(given);
    if (placed !== given) moved++;
    const slide = editableSlide(placed, MOST_WORK - work);
    if (slide.left) left++;
    if (!slide.tables && !slide.merged && placed === given) continue;
    tables += slide.tables;
    merged += slide.merged;
    work += slide.work;
    files[name] = strToU8(slide.xml);
  }
  return tables || merged || moved ? { file: yield* zipParMorceaux(files), tables, left } : null;
}
