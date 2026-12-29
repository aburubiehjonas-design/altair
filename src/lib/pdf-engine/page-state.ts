/**
 * AltairPDF, « Modifier » : réglages en place à un endroit d'une page (repère, couleurs, découpage). Une image rognée par un découpage
 * peut ainsi en sortir sans changer de rang : reposée à la fin de la page, un fond passerait devant le texte. Règles pures.
 */
import { bounds, mul, numbers, operators, overlap, type Matrix, type Operator, type Rect } from "./page-operators";

/** Cadre d'un découpage, absent sans découpage. `odd` : il n'est pas un rectangle droit, ce cadre le contient seulement. */
export type Clip = (Rect & { odd?: boolean }) | undefined;

const PATH = new Set(["m", "l", "c", "v", "y", "h", "re"]);
const PAINTS = new Set(["n", "f", "F", "f*", "S", "s", "B", "B*", "b", "b*"]);

/** Le tracé est-il un rectangle droit ? Son cadre, ou null. */
function straightBox(pts: [number, number][]): Rect | null {
  const open = pts.length === 5 ? pts.slice(0, 4) : pts;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const closed = pts.length < 5 || (near(pts[4]![0], pts[0]![0]) && near(pts[4]![1], pts[0]![1]));
  if (open.length !== 4 || !closed) return null;
  // Un côté couché, un côté debout, et ainsi de suite.
  const flat = open.map((p, i) => {
    const q = open[(i + 1) % 4]!;
    return near(p[1], q[1]) ? "couché" : near(p[0], q[0]) ? "debout" : "penché";
  });
  if (flat.includes("penché") || flat[0] === flat[1] || flat[0] !== flat[2] || flat[1] !== flat[3]) return null;
  return bounds(open);
}

/** Suit les tracés d'un contenu : à chaque instruction, rend le découpage en place une fois qu'elle est passée. */
export function clipFollower(): (o: Operator, ctm: Matrix, now: Clip) => Clip {
  let pts: [number, number][] = [];
  /** Cadre de tout le tracé. */
  let all: Rect | null = null;
  let odd = false;
  let cuts = false;
  const add = (ctm: Matrix, x: number, y: number) => {
    const m = mul([1, 0, 0, 1, x, y], ctm);
    const at: [number, number] = [m[4], m[5]];
    if (pts.length < 5) pts.push(at);
    else odd = true;
    all = all ? bounds([[all.x, all.y], [all.x + all.w, all.y + all.h], at]) : { x: at[0], y: at[1], w: 0, h: 0 };
  };
  return (o, ctm, now) => {
    if (o.name === "re") {
      const v = numbers(o, 4);
      odd ||= !v || pts.length > 0;
      if (v) {
        const [x, y, w, h] = v as [number, number, number, number];
        add(ctm, x, y);
        add(ctm, x + w, y);
        add(ctm, x + w, y + h);
        add(ctm, x, y + h);
      }
    } else if (o.name === "m" || o.name === "l") {
      const v = numbers(o, 2);
      odd ||= !v || (o.name === "m" && pts.length > 0);
      if (v) add(ctm, v[0]!, v[1]!);
    } else if (o.name === "c" || o.name === "v" || o.name === "y") {
      // Une courbe tient dans le cadre de ses points de réglage.
      odd = true;
      const v = numbers(o, o.name === "c" ? 6 : 4) ?? [];
      for (let i = 0; i + 1 < v.length; i += 2) add(ctm, v[i]!, v[i + 1]!);
    } else if (o.name === "W" || o.name === "W*") cuts = true;
    else if (PAINTS.has(o.name)) {
      const box = cuts && all ? (!odd && straightBox(pts)) || { ...all, odd: true } : undefined;
      pts = [];
      all = null;
      odd = cuts = false;
      if (box) return now ? { ...overlap(now, box), odd: now.odd || ("odd" in box && box.odd) } : box;
    }
    return now;
  };
}

export interface PageState {
  /** Sauvegardes (« q ») ouvertes à cet endroit. */
  open: number;
  /** Repère et réglages, découpages exclus. */
  look: string;
  /** Tout, découpages compris. */
  flat: string;
  /** La même chose, avec les mêmes sauvegardes ouvertes et une de plus autour. */
  whole: string;
}

/** Réglages dont seul le dernier compte, réunis par famille. */
const LAST: Record<string, string> = {
  ...{ g: "fond", rg: "fond", k: "fond", cs: "fond", G: "trait", RG: "trait", K: "trait", CS: "trait" },
  ...Object.fromEntries(
    ["w", "J", "j", "M", "d", "ri", "i", "Tf", "Tc", "Tw", "Tz", "TL", "Ts", "Tr"].map((k) => [k, k]),
  ),
};
/** Instructions recopiées, et leur taille, au plus. */
const MOST_STEPS = 400;
const MOST_TEXT = 20_000;

type Step = { start: number; end: number; clip?: boolean };
/** Réglages d'une sauvegarde : dans l'ordre, et les derniers de chaque famille (la couleur suit son espace de couleurs). */
type Level = { order: Step[]; last: Map<string, Step[]> };
const fresh = (): Level => ({ order: [], last: new Map() });

/** Range un réglage dans sa sauvegarde ; sans effet pour toute autre instruction. */
function keep(level: Level, o: Operator) {
  const family = LAST[o.name];
  if (family) level.last.set(family, [o]);
  else if (o.name === "sc" || o.name === "scn") {
    const space = level.last.get("fond")?.[0];
    level.last.set("fond", space ? [space, o] : [o]);
  } else if (o.name === "SC" || o.name === "SCN") {
    const space = level.last.get("trait")?.[0];
    level.last.set("trait", space ? [space, o] : [o]);
  } else if (o.name === "cm" || o.name === "gs") level.order.push(o);
}

/**
 * Réglages en place juste avant l'instruction qui contient chacune des positions `ats`, lus en un seul passage. Une position manque si
 * on ne peut pas les remettre à l'identique : au milieu d'un texte, sauvegardes mal fermées, ou trop de réglages.
 */
export function statesAt(b: Uint8Array, ats: Iterable<number>): Map<number, PageState> {
  const wanted = [...new Set(ats)].sort((x, y) => x - y);
  const found = new Map<number, PageState>();
  let next = 0;
  const levels = [fresh()];
  let path = -1;
  let cut = -1;
  let text = false;
  for (const o of operators(b)) {
    for (; next < wanted.length && o.end > wanted[next]!; next++) {
      const state = text ? undefined : written(b, levels);
      if (state) found.set(wanted[next]!, state);
    }
    if (next >= wanted.length) return found;
    const level = levels.at(-1)!;
    if (o.name === "q") levels.push(fresh());
    else if (o.name === "Q") {
      levels.pop();
      if (!levels.length) return found;
    } else if (o.name === "BT") text = true;
    else if (o.name === "ET") text = false;
    else if (PATH.has(o.name)) path = path < 0 ? o.start : path;
    else if (o.name === "W" || o.name === "W*") cut = o.end;
    else if (PAINTS.has(o.name)) {
      if (cut >= 0 && path >= 0) level.order.push({ start: path, end: cut, clip: true });
      path = cut = -1;
    } else keep(level, o);
    if (level.order.length > MOST_STEPS || levels.length > MOST_STEPS) return found;
  }
  return found;
}

function written(b: Uint8Array, levels: Level[]): PageState | undefined {
  const steps = levels.map((l) => [...l.order, ...[...l.last.values()].flat()]);
  const all = steps.flat();
  if (all.length > MOST_STEPS || all.reduce((t, s) => t + s.end - s.start, 0) > MOST_TEXT) return undefined;
  const say = (s: Step) => `${Buffer.from(b.subarray(s.start, s.end)).toString("latin1")}${s.clip ? " n" : ""}\n`;
  return {
    open: levels.length - 1,
    look: all
      .filter((s) => !s.clip)
      .map(say)
      .join(""),
    flat: all.map(say).join(""),
    whole: steps.map((l) => `q ${l.map(say).join("")}`).join(""),
  };
}
