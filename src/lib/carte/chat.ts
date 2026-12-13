/**
 * Ma carte, modifier par message (v0.294) : « Enlève le tartare », « Ajoute burger du chef 18 € dans les plats, bœuf,
 * cheddar », « Renomme X en Y », « croque à 13,50 », « +1 € sur les desserts », « Déplace X après Y ».
 * Compris par des règles (aucune IA payante). La carte est d'abord lue en lignes, rubriques (Entrées, Plats…) et plats
 * (une ligne avec un prix, puis sa description plus petite ou en italique) ; chaque consigne change les textes et la
 * mise en page de la version (`layout.ts`), jamais le PDF d'origine.
 */
import { textWidth } from "@/lib/affichage/rules";
import { adjustPrice, isPrice, standardFace, type CardEdits, type CardItem, type PriceChange } from "./rules";
import { ADDED_FROM, MAX_ADDED, allItems, current, isAddedId, type CardLayout } from "./layout";

export type CardState = { edits: CardEdits; layout: CardLayout };
export type ChatChoice = { label: string; message: string };
export type ChatReply = { text: string; choices?: ChatChoice[] };
export type ChatResult = { state: CardState; replies: ChatReply[]; understood: boolean; changed: string[] };

/* ──────────────── Lecture de la carte ──────────────── */

type Line = { page: number; names: CardItem[]; prices: CardItem[]; y: number; size: number; x0: number; x1: number; top: number; bottom: number; text: string; italic: boolean };
export type Dish = { name: string; lines: Line[]; ids: string[]; priceId: string | null; page: number; top: number; bottom: number; x0: number; x1: number };
export type Section = { title: string | null; key: string; page: number; heading: Line | null; dishes: Dish[] };

export const norm = (s: string) => s.toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[’'`]/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
/** « Desserts » ≈ « dessert », « Les entrées » ≈ « entree ». */
const stem = (s: string) => norm(s).split(" ").filter((w) => !ARTICLES.has(w)).map((w) => (w.length > 3 ? w.replace(/(s|x)$/, "") : w)).join(" ");
const ARTICLES = new Set(["le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "nos", "notre", "mes", "ma", "mon"]);
const SECTION_WORDS = /\b(entree|plat|dessert|boisson|vin|cocktail|fromage|partager|tapas|aperitif|biere|soft|cafe|the|formule|menu|enfant|salade|burger|pizza|pate|viande|poisson|accompagnement|garniture|suggestion|brunch|petit dejeuner|digestif|champagne|spiritueux|planche|snack|sandwich|glace|crepe|douceur|starter|main|side)s?\b/;

const top = (i: CardItem) => i.y - i.size * 0.92;
const bottom = (i: CardItem) => i.y + i.size * 0.26;
const isUpperTitle = (t: string) => { const l = t.replace(/[^A-Za-zÀ-ÿ]/g, ""); return l.length >= 3 && l === l.toUpperCase(); };

/** Textes visibles (place actuelle) groupés en lignes : textes voisins sur la même ligne de base, prix rattachés à gauche. */
export function readLines(items: CardItem[], st: CardState): Line[] {
  const vis = allItems(items, st.layout).map((i) => current(i, st.edits, st.layout)).filter((i) => i.text.trim());
  const lines: Line[] = [];
  const pages = [...new Set(vis.map((i) => i.page))].sort((a, b) => a - b);
  for (const page of pages) {
    const list = vis.filter((i) => i.page === page).sort((a, b) => a.y - b.y || a.x - b.x);
    const used = new Set<string>();
    const same = (a: CardItem, b: CardItem) => Math.abs(a.y - b.y) < Math.max(a.size, b.size) * 0.5;
    for (const a of list) {
      if (used.has(a.id) || isPrice(a.text)) continue;
      used.add(a.id);
      const names = [a];
      // Morceaux du même nom (police différente au milieu d'une ligne) : collés à moins d'une taille de police.
      for (;;) {
        const last = names[names.length - 1]!;
        const next = list.find((b) => !used.has(b.id) && !isPrice(b.text) && same(last, b) && b.x >= last.x + last.w - 1 && b.x - (last.x + last.w) < Math.max(last.size, b.size) * 1.2);
        if (!next) break;
        used.add(next.id); names.push(next);
      }
      lines.push(mkLine(page, names, []));
    }
    // Prix : rattaché au nom le plus proche à sa gauche sur la même ligne ; sinon ligne à part.
    for (const p of list.filter((i) => !used.has(i.id))) {
      const host = lines.filter((l) => l.page === page && same(l.names[0]!, p) && l.x0 <= p.x).sort((a, b) => b.x1 - a.x1)[0];
      if (host) { host.prices.push(p); Object.assign(host, mkLine(page, host.names, host.prices)); } else lines.push(mkLine(page, [], [p]));
    }
  }
  return lines.sort((a, b) => a.page - b.page || a.y - b.y || a.x0 - b.x0);
}

function mkLine(page: number, names: CardItem[], prices: CardItem[]): Line {
  const all = [...names, ...prices];
  return {
    page, names, prices, y: all[0]!.y, size: Math.max(...all.map((i) => i.size)),
    x0: Math.min(...all.map((i) => i.x)), x1: Math.max(...all.map((i) => i.x + i.w)),
    top: Math.min(...all.map(top)), bottom: Math.max(...all.map(bottom)),
    text: names.map((n) => n.text).join(" ").replace(/\s+/g, " ").trim(), italic: names.length > 0 && names.every((n) => n.font.italic),
  };
}

const isHeading = (l: Line) => !l.prices.length && l.names.length > 0 && l.text.length <= 40
  && (SECTION_WORDS.test(norm(l.text)) && l.text.split(/\s+/).length <= 4 || isUpperTitle(l.text));
const overlaps = (a: { x0: number; x1: number }, b: { x0: number; x1: number }, pad = 0) => a.x0 - pad < b.x1 && b.x0 - pad < a.x1;

/** Rubriques et plats de la carte, dans l'ordre de lecture. */
export function readSections(items: CardItem[], st: CardState): Section[] {
  const lines = readLines(items, st);
  const headings = lines.filter(isHeading);
  const sections = new Map<Line | null, Section>();
  const sectionOf = (l: Line): Section => {
    const above = headings.filter((h) => h.page === l.page && h.y < l.y);
    const mid = (h: Line) => (h.x0 + h.x1) / 2;
    const h = above.filter((x) => mid(x) >= l.x0 - 30 && mid(x) <= l.x1 + 30).at(-1) ?? above.filter((x) => overlaps(x, l, 10)).at(-1) ?? null;
    let s = sections.get(h);
    if (!s) { s = { title: h?.text ?? null, key: h ? stem(h.text) : "", page: h?.page ?? l.page, heading: h, dishes: [] }; sections.set(h, s); }
    return s;
  };
  for (const h of headings) sectionOf({ ...h, y: h.y + 0.01 });
  let last: Dish | null = null;
  for (const l of lines) {
    if (isHeading(l)) { last = null; continue; }
    const prevSameCol = last && last.page === l.page && overlaps(last, l, 20);
    const nameLine = last?.lines[0];
    const isDesc = !l.prices.length && prevSameCol && nameLine && l.top - last!.bottom < l.size * 1.6
      && (l.size < nameLine.size * 0.95 || (l.italic && !nameLine.italic) || (!nameLine.names.length));
    if (isDesc && last) {
      last.lines.push(l); last.ids.push(...l.names.map((n) => n.id));
      last.bottom = Math.max(last.bottom, l.bottom); last.x0 = Math.min(last.x0, l.x0); last.x1 = Math.max(last.x1, l.x1);
      continue;
    }
    if (!l.names.length) continue; // prix seul : laissé tel quel
    const s = sectionOf(l);
    if (!l.prices.length) {
      // Texte sans prix loin des plats ou d'une autre taille (mention « Prix nets », pied de page) : pas un plat.
      const priced = s.dishes.filter((d) => d.priceId);
      const far = last && l.top - last.bottom > l.size * 4;
      if (priced.length && (far || priced.every((d) => Math.abs(d.lines[0]!.size - l.size) > l.size * 0.1))) { last = null; continue; }
    }
    last = { name: l.text, lines: [l], ids: [...l.names, ...l.prices].map((i) => i.id), priceId: l.prices[0]?.id ?? null, page: l.page, top: l.top, bottom: l.bottom, x0: l.x0, x1: l.x1 };
    s.dishes.push(last);
  }
  return [...sections.values()].filter((s) => s.dishes.length || s.heading);
}

/* ──────────────── Recherche d'un plat, d'une rubrique ──────────────── */

type Found<T> = { kind: "one"; item: T } | { kind: "many"; items: T[] } | { kind: "none"; near: T[] };

function findDish(sections: Section[], query: string): Found<Dish & { section: Section }> {
  const quoted = /^[«"“]\s*(.+?)\s*[»"”]$/.exec(query.trim());
  const q = norm(quoted ? quoted[1]! : query).replace(/^(le|la|les|l|un|une) /, "");
  const all = sections.flatMap((s) => s.dishes.map((d) => ({ ...d, section: s })));
  if (!q) return { kind: "none", near: [] };
  const tiers = [
    all.filter((d) => norm(d.name) === q),
    all.filter((d) => norm(d.name).startsWith(`${q} `) || norm(d.name).startsWith(q)),
    all.filter((d) => ` ${norm(d.name)} `.includes(` ${q} `)),
    all.filter((d) => norm(d.name).includes(q)),
  ];
  for (const t of tiers) {
    if (t.length === 1) return { kind: "one", item: t[0]! };
    if (t.length > 1) return quoted ? { kind: "one", item: t[0]! } : { kind: "many", items: t.slice(0, 6) };
  }
  const words = q.split(" ").filter((w) => w.length >= 3);
  const near = all.filter((d) => words.some((w) => norm(d.name).includes(w.replace(/(s|x)$/, ""))));
  return { kind: "none", near: near.slice(0, 5) };
}

function findSection(sections: Section[], query: string): Section | null {
  const q = stem(query);
  if (!q) return null;
  const named = sections.filter((s) => s.title);
  return named.find((s) => s.key === q) ?? named.find((s) => s.key.includes(q)) ?? (q.split(" ").length <= 3 ? named.find((s) => q.includes(s.key)) : undefined) ?? null;
}

/* ──────────────── Prix ──────────────── */

const PRICE_IN = /(\d{1,4})(?:[.,](\d{1,2}))?\s*(?:€|euros?|eur)?/i;
function cents(raw: string): number | null {
  const m = /^(\d{1,4})(?:[.,](\d{1,2}))?$/.exec(raw.replace(/\s|€|euros?|eur/gi, ""));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : null;
}
const centsOf = (priceText: string) => { const m = PRICE_IN.exec(priceText); return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : 0; };
/** Prix écrit comme celui d'un autre plat de la carte (virgule, « € » collé ou non). */
const formatLike = (template: string, c: number) => adjustPrice(template, { euroCents: c - centsOf(template) }, "0.01") ?? `${(c / 100).toFixed(2).replace(".", ",")} €`;
const euros = (c: number) => `${Math.floor(c / 100)},${String(c % 100).padStart(2, "0")} €`;

/* ──────────────── Opérations ──────────────── */

const clone = (st: CardState): CardState => ({ edits: { ...st.edits }, layout: { ...st.layout, moves: { ...st.layout.moves }, added: st.layout.added.map((a) => ({ ...a })) } });
const shift = (st: CardState, ids: string[], dy: number) => { for (const id of ids) st.layout.moves[id] = Math.round(((st.layout.moves[id] ?? 0) + dy) * 100) / 100; };

export function setText(st: CardState, items: CardItem[], id: string, text: string) {
  const a = st.layout.added.find((x) => x.id === id);
  if (a) { a.text = text; a.w = textWidth(text, a.size, standardFace(a.font)); return; }
  const it = items.find((x) => x.id === id);
  if (it && text === it.text) delete st.edits[id]; else st.edits[id] = text;
}

/** Retire un plat (nom, prix, description) ; les plats du dessous, dans la même rubrique, remontent d'autant. */
function removeDish(st: CardState, items: CardItem[], s: Section, d: Dish) {
  const i = s.dishes.indexOf(s.dishes.find((x) => x.ids[0] === d.ids[0])!);
  const next = s.dishes[i + 1];
  const h = next ? next.top - d.top : 0;
  for (const id of d.ids) {
    if (isAddedId(id)) { st.layout.added = st.layout.added.filter((a) => a.id !== id); delete st.layout.moves[id]; delete st.edits[id]; }
    else setText(st, items, id, "");
  }
  for (const n of s.dishes.slice(i + 1)) shift(st, n.ids, -h);
}

type NewDish = { name: string; price: number | null; desc: string | null };

/** Nouveau plat en fin de rubrique, dans le style d'un plat de la rubrique ; refusé s'il n'y a plus de place. */
function addDish(st: CardState, items: CardItem[], pageH: Record<number, number>, s: Section, nd: NewDish, after?: Dish): string | null {
  if (!s.dishes.length) return `La rubrique « ${s.title ?? "?"} » n'a pas encore de plat à copier : ajoutez-le en cliquant sur la carte.`;
  const tpl = (nd.desc ? s.dishes.find((d) => d.lines.length > 1 && d.lines[0]!.names.length) : null) ?? [...s.dishes].reverse().find((d) => d.lines[0]!.names.length) ?? s.dishes.at(-1)!;
  const tops = s.dishes.map((d) => d.top);
  const gaps = s.dishes.slice(1).map((d, k) => d.top - s.dishes[k]!.bottom).filter((g) => g > 0).sort((a, b) => a - b);
  const gap = gaps.length ? gaps[Math.floor(gaps.length / 2)]! : tpl.lines[0]!.size * 0.5;
  const nameL = tpl.lines[0]!;
  const descL = tpl.lines[1];
  // Gabarit du nouveau plat (positions relatives au haut du plat copié).
  const parts: CardItem[] = [];
  const base = (i: CardItem, text: string): CardItem => ({ ...i, id: "", text, w: textWidth(text, i.size, standardFace(i.font)), y: i.y - tpl.top, room: Math.max(i.room ?? 0, i.w) });
  parts.push(base(nameL.names[0]!, nd.name));
  const pTpl = nameL.prices[0] ?? s.dishes.flatMap((d) => d.lines[0]!.prices)[0];
  if (nd.price !== null) {
    if (!pTpl) return `Je ne trouve pas de prix dans « ${s.title ?? "cette rubrique"} » pour copier sa mise en forme.`;
    const pt = formatLike(pTpl.text, nd.price);
    const p = base(pTpl, pt);
    if (!nameL.prices[0]) p.y = nameL.y - tpl.top;
    if (pTpl.align === "right") p.x = pTpl.x + pTpl.w - p.w;
    parts.push(p);
  }
  if (nd.desc) {
    if (descL?.names[0]) parts.push(base(descL.names[0], nd.desc));
    else { const n = nameL.names[0]!; const size = Math.round(n.size * 0.8 * 10) / 10; parts.push({ ...base(n, nd.desc), size, font: { ...n.font, bold: false, italic: true }, y: n.y - tpl.top + n.size * 1.2, w: textWidth(nd.desc, size, standardFace({ ...n.font, bold: false })) }); }
  }
  const height = Math.max(...parts.map((p) => p.y + p.size * 0.26)) - Math.min(...parts.map((p) => p.y - p.size * 0.92));
  const at = after ? s.dishes.findIndex((d) => d.ids[0] === after.ids[0]) + 1 : s.dishes.length;
  const prev = s.dishes[at - 1];
  const newTop = prev ? prev.bottom + gap : tops[0]!;
  const below = s.dishes.slice(at);
  const push = below.length ? newTop + height + gap - below[0]!.top : 0;
  // Place libre : rien d'autre (rubrique suivante, bas de page) entre le haut du nouveau plat et sa fin, dans la même colonne.
  const end = (below.length ? Math.max(...below.map((d) => d.bottom)) + push : newTop + height);
  const span = { x0: Math.min(s.dishes[0]!.x0, ...parts.map((p) => p.x)), x1: Math.max(...s.dishes.map((d) => d.x1)) };
  const mine = new Set(s.dishes.flatMap((d) => d.ids));
  const obstacles = allItems(items, st.layout).map((i) => current(i, st.edits, st.layout))
    .filter((i) => i.page === s.page && i.text.trim() && !mine.has(i.id) && i.y > newTop && overlaps({ x0: i.x, x1: i.x + i.w }, span, 4));
  const limit = Math.min((pageH[s.page] ?? Infinity) - 14, ...obstacles.map(top));
  if (end > limit + 0.5) return `Plus assez de place sous « ${s.title ?? "cette rubrique"} » pour un plat de plus. Retirez ou raccourcissez un plat, ou modifiez la carte dans Canva.`;
  if (st.layout.added.length + parts.length > MAX_ADDED) return "Trop de textes ajoutés sur cette version de la carte.";
  let n = Math.max(ADDED_FROM - 1, ...st.layout.added.map((a) => Number(a.id.split("-")[1])));
  for (const p of parts) st.layout.added.push({ ...p, id: `p${s.page}-${++n}`, page: s.page, y: Math.round((p.y + newTop) * 100) / 100 });
  for (const d of below) shift(st, d.ids, push);
  return null;
}

/** Remet les plats d'une rubrique dans un nouvel ordre, en gardant les mêmes écarts entre plats. */
function reorder(st: CardState, s: Section, order: Dish[]) {
  const gaps = s.dishes.slice(1).map((d, k) => d.top - s.dishes[k]!.bottom);
  let t = s.dishes[0]!.top;
  order.forEach((d, k) => {
    if (k > 0) t += gaps[k - 1] ?? 0;
    shift(st, d.ids, t - d.top);
    t += d.bottom - d.top;
  });
}

/* ──────────────── Consignes ──────────────── */

const VERB = /^(enl[eè]ve|retire|supprime|efface|vire|ajoute|rajoute|renomme|rebaptise|remplace|d[ée]place|monte|descends?|mets|met|passe|change|augmente|baisse|description|[+\-−]\s*\d)/i;
const clauseSplit = (msg: string) => {
  const raw = msg.split(/\s*(?:\n|;|\s+puis\s+)\s*/).flatMap((p) => p.split(/\s+et\s+(?=\S)/));
  const out: string[] = [];
  for (const p of raw) {
    const t = p.trim();
    if (!t) continue;
    // « Fish et chips » : « et » coupe seulement devant une nouvelle consigne (verbe, +1 €, « X à 12 »).
    const prev = out[out.length - 1];
    const complete = (x: string) => VERB.test(x) || /\d/.test(x);
    if (prev !== undefined && !(complete(prev) && (VERB.test(t) || /\s(?:à|a)\s*\d/.test(t)))) out[out.length - 1] = `${prev} et ${t}`; else out.push(t);
  }
  return out;
};

const chooseDish = (verb: string, items: Dish[], rest = "") => items.map((d) => ({ label: d.name, message: `${verb} « ${d.name} »${rest}` }));

/** Applique un message (une ou plusieurs consignes) à la version de la carte. */
export function applyCardChat(items: CardItem[], pageH: Record<number, number>, state: CardState, message: string): ChatResult {
  let st = clone(state);
  const replies: ChatReply[] = [];
  const changed: string[] = [];
  let understood = false;
  for (const clause of clauseSplit(message.replace(/\s+/g, " ").trim()).slice(0, 8)) {
    const r = applyClause(items, pageH, st, clause.replace(/[.!]+$/, "").trim());
    if (r.understood) understood = true;
    if (r.state) st = r.state;
    replies.push(r.reply);
    if (r.state) changed.push(...r.changed);
  }
  return { state: st, replies, understood, changed };
}

type ClauseResult = { state: CardState | null; reply: ChatReply; understood: boolean; changed: string[] };
const ok = (state: CardState, text: string, changed: string[]): ClauseResult => ({ state, reply: { text }, understood: true, changed });
const no = (text: string, choices?: ChatChoice[]): ClauseResult => ({ state: null, reply: { text, ...(choices?.length ? { choices } : {}) }, understood: true, changed: [] });

function notFound(verb: string, query: string, f: { kind: "many"; items: Dish[] } | { kind: "none"; near: Dish[] }, rest = ""): ClauseResult {
  if (f.kind === "many") return no(`Plusieurs plats correspondent à « ${query} ». Lequel ?`, chooseDish(verb, f.items, rest));
  if (f.near.length) return no(`Je ne trouve pas « ${query} » tel quel. Vous parlez de :`, chooseDish(verb, f.near, rest));
  return no(`Je ne trouve pas « ${query} » sur la carte. Écrivez le nom comme sur la carte, ou cliquez sur le texte pour le changer.`);
}

function parseNewDish(raw: string, sections: Section[]): { dish: NewDish; section: Section | null; sectionWord: string | null } {
  let t = raw.trim();
  let desc: string | null = null;
  const avec = /\s+(?:avec|:)\s+(.+)$/.exec(t);
  let section: Section | null = null, sectionWord: string | null = null;
  const sec = /\s(?:dans|parmi|côté|cote)\s+(?:les |la |le |l'|l’|nos )?([^,\d]+?)(?=,|$|\s+avec\s)/i.exec(t)
    ?? /\s(?:en|aux?|à la|a la)\s+(?:les |la |le |l'|l’|nos )?([^,\d]+?)(?=,|$|\s+avec\s)/i.exec(t);
  if (sec) { sectionWord = sec[1]!.trim(); section = findSection(sections, sectionWord); if (section) t = (t.slice(0, sec.index) + t.slice(sec.index + sec[0].length)).trim(); }
  if (avec && !desc) { desc = avec[1]!.trim(); t = t.slice(0, t.lastIndexOf(avec[0].trim())).trim(); }
  const comma = t.indexOf(",");
  let head = t, tail: string | null = null;
  const pm = /(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:€|euros?|eur)?(?=\s*(?:,|$))/i.exec(t);
  if (pm) { head = t.slice(0, pm.index).trim().replace(/[,:-]$/, "").trim(); tail = t.slice(pm.index + pm[0].length).replace(/^\s*,\s*/, "").trim() || null; }
  else if (comma > 0) { head = t.slice(0, comma).trim(); tail = t.slice(comma + 1).trim() || null; }
  desc = desc ?? tail;
  const name = head.replace(/\s+(?:à|a|pour)$/i, "").trim();
  const cap = (s: string) => (s ? s[0]!.toLocaleUpperCase("fr-FR") + s.slice(1) : s);
  return { dish: { name: cap(name), price: pm ? cents(pm[1]!) : null, desc: desc ? desc.replace(/^(avec|:)\s+/i, "") : null }, section, sectionWord };
}

function applyClause(items: CardItem[], pageH: Record<number, number>, base: CardState, c: string): ClauseResult {
  const st = clone(base);
  const sections = readSections(items, st);
  let m: RegExpExecArray | null;

  // Retirer un plat.
  if ((m = /^(?:enl[eè]ve|enlever|retire|retirer|supprime|supprimer|efface|effacer|vire|virer)\s+(?:le |la |les |l'|l’)?(.+)$/i.exec(c))) {
    const f = findDish(sections, m[1]!);
    if (f.kind !== "one") return notFound("Enlève", m[1]!, f);
    removeDish(st, items, f.item.section, f.item);
    const price = f.item.lines[0]!.prices[0]?.text;
    return ok(st, `Retiré : ${f.item.name}${f.item.section.title ? ` (${f.item.section.title}${price ? `, ${price}` : ""})` : price ? ` (${price})` : ""}.${f.item.section.dishes.at(-1)?.ids[0] !== f.item.ids[0] ? " Les plats du dessous remontent." : ""}`, f.item.ids);
  }

  // Ajouter un plat.
  if ((m = /^(?:ajoute|ajouter|rajoute|rajouter|nouveau plat)\s*:?\s+(?:un |une |le |la |l'|l’)?(.+)$/i.exec(c)) && !/\s(?:après|apres|avant)\s/i.test(m[1]!) && !/^(?:le |la )?prix/i.test(m[1]!)) {
    const { dish, section, sectionWord } = parseNewDish(m[1]!, sections);
    if (!dish.name) return no("Donnez le nom du plat, par exemple « Ajoute burger du chef 18 € dans les plats ».");
    const named = sections.filter((s) => s.title && s.dishes.length);
    const target = section ?? (named.length === 1 ? named[0]! : null);
    if (!target) {
      return no(sectionWord ? `Je ne trouve pas la rubrique « ${sectionWord} ». Dans laquelle ?` : "Dans quelle rubrique ?",
        named.slice(0, 6).map((s) => ({ label: s.title!, message: `Ajoute ${dish.name}${dish.price !== null ? ` ${euros(dish.price)}` : ""} dans ${s.title}${dish.desc ? `, ${dish.desc}` : ""}` })));
    }
    const before = st.layout.added.length;
    const err = addDish(st, items, pageH, target, dish);
    if (err) return no(err);
    const price = st.layout.added.slice(before).find((a) => isPrice(a.text))?.text;
    return ok(st, `Ajouté en fin de ${target.title} : ${dish.name}${price ? `, ${price}` : ""}${dish.desc ? ", avec sa description" : ""}, dans la même police que les autres plats.`, st.layout.added.slice(before).map((a) => a.id));
  }

  // Renommer.
  if ((m = /^(?:renomme|renommer|rebaptise|remplace|change le nom (?:de|du|des))\s+(.+?)\s+(?:en|par|:|->|→)\s+(.+)$/i.exec(c)) || (m = /^(.+?)\s+(?:devient|s'appelle désormais|s’appelle désormais)\s+(.+)$/i.exec(c))) {
    const f = findDish(sections, m[1]!);
    if (f.kind !== "one") return notFound("Renomme", m[1]!, f, ` en ${m[2]}`);
    const line = f.item.lines[0]!;
    const name = m[2]!.replace(/^[«"“]\s*|\s*[»"”]$/g, "").trim();
    setText(st, items, line.names[0]!.id, name);
    for (const n of line.names.slice(1)) setText(st, items, n.id, "");
    return ok(st, `${f.item.name} → ${name}.`, line.names.map((n) => n.id));
  }

  // Changer la description.
  if ((m = /^(?:change |modifie )?(?:la )?description (?:de|du|des|d')\s*(.+?)\s*:\s*(.+)$/i.exec(c))) {
    const f = findDish(sections, m[1]!);
    if (f.kind !== "one") return notFound("Description de", m[1]!, f, ` : ${m[2]}`);
    const d = f.item.lines[1];
    if (!d?.names.length) return no(`${f.item.name} n'a pas de description sur la carte : écrivez « Enlève ${f.item.name} » puis « Ajoute ${f.item.name} … dans …, ${m[2]} ».`);
    setText(st, items, d.names[0]!.id, m[2]!.trim());
    for (const n of d.names.slice(1)) setText(st, items, n.id, "");
    for (const l of f.item.lines.slice(2)) for (const n of l.names) setText(st, items, n.id, "");
    return ok(st, `Description de ${f.item.name} : ${m[2]!.trim()}.`, d.names.map((n) => n.id));
  }

  // Hausse ou baisse : « +1 € sur les desserts », « augmente tout de 3 % », « baisse le croque de 0,50 € ».
  let change: { sign: number; amount: string; unit: string; target: string } | null = null;
  if ((m = /^([+\-−])\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(€|euros?|%)\s*(?:sur|pour|à|a|aux?|de)\s+(.+)$/i.exec(c))) change = { sign: m[1] === "+" ? 1 : -1, amount: m[2]!, unit: m[3]!, target: m[4]! };
  else if ((m = /^(augmente|monte|baisse|diminue|réduis|reduis)\s+(.+?)\s+(?:de\s+)(\d{1,3}(?:[.,]\d{1,2})?)\s*(€|euros?|%)$/i.exec(c))) change = { sign: /^(augmente|monte)/i.test(m[1]!) ? 1 : -1, amount: m[3]!, unit: m[4]!, target: m[2]! };
  if (change) {
    const amt = cents(change.amount)!;
    const pc: PriceChange = change.unit === "%" ? { percentTenths: change.sign * Math.round(amt / 10) } : { euroCents: change.sign * amt };
    if (change.unit === "%" && (amt === 0 || amt > 5000)) return no("Indiquez un pourcentage entre 1 et 50.");
    const tg = change.target.replace(/^(?:les |la |le |l'|tous les |toute la |tout le )/i, "").trim();
    let dishes: Dish[]; let label: string;
    if (/^(tout|tous|toute|prix|carte|tous les prix|la carte|toute la carte)$/i.test(tg) || /^(tous les )?prix$/i.test(tg)) { dishes = sections.flatMap((s) => s.dishes); label = "Toute la carte"; }
    else {
      const s = findSection(sections, tg);
      if (s) { dishes = s.dishes; label = s.title!; }
      else {
        const f = findDish(sections, tg);
        if (f.kind !== "one") return notFound(change.sign > 0 ? "Augmente" : "Baisse", tg, f, ` de ${change.amount} ${change.unit}`);
        dishes = [f.item]; label = f.item.name;
      }
    }
    const done: string[] = [];
    const ids: string[] = [];
    for (const d of dishes) for (const p of d.lines[0]!.prices) {
      const next = adjustPrice(p.text, pc, "0.1");
      if (next === null || next === p.text) continue;
      setText(st, items, p.id, next); ids.push(p.id); done.push(`${d.name} : ${p.text} → ${next}`);
    }
    if (!done.length) return no(`Aucun prix trouvé pour « ${change.target} ».`);
    return ok(st, `${label} (${done.length} prix) : ${done.slice(0, 4).join(" ; ")}${done.length > 4 ? " ; …" : ""}.`, ids);
  }

  // Prix d'un plat : « croque à 13,50 », « le prix du burger : 18 € ».
  if ((m = /^(?:(?:mets|met|passe|change)\s+)?(?:le prix (?:de |du |des |d')?)?(.+?)(?:\s+(?:à|a)\s*|\s*(?::|=|->|→)\s*)(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:€|euros?|eur)?$/i.exec(c))) {
    const q = m[1]!.replace(/^(?:le |la |les |l'|l’)/i, "");
    const f = findDish(sections, q);
    if (f.kind !== "one") return notFound("Mets", q, f, ` à ${m[2]} €`);
    const p = f.item.lines[0]!.prices[0];
    if (!p) return no(`${f.item.name} n'a pas de prix sur la carte.`);
    const next = formatLike(p.text, cents(m[2]!)!);
    setText(st, items, p.id, next);
    return ok(st, `${f.item.name} : ${p.text} → ${next}.`, [p.id]);
  }

  // Déplacer : « Déplace X après Y », « avant Y », « en premier », « en dernier », « dans les desserts ».
  const MV = "(?:d[ée]place|d[ée]placer|monte|descends?|mets|met|passe)\\s+(?:le |la |les |l'|l’)?";
  if ((m = new RegExp(`^${MV}(.+?)\\s+(après|apres|avant|sous|au-dessus de|au dessus de|en dessous de)\\s+(.+)$`, "i").exec(c))
    || (m = new RegExp(`^${MV}(.+?)\\s+(en premier|en haut|en tête|en tete|en dernier|en bas)()$`, "i").exec(c))
    || (m = new RegExp(`^${MV}(.+?)\\s+(dans|vers)\\s+(.+)$`, "i").exec(c))) {
    const f = findDish(sections, m[1]!);
    const where = m[2]!.toLowerCase().replace("apres", "après");
    if (f.kind !== "one") return notFound("Déplace", m[1]!, f, ` ${m[2]} ${m[3]}`.trimEnd());
    const d = f.item, s = d.section;
    const others = s.dishes.filter((x) => x.ids[0] !== d.ids[0]);
    const cur = s.dishes.find((x) => x.ids[0] === d.ids[0])!;
    let order: Dish[] | null = null;
    if (/^(en premier|en haut|en tête|en tete)$/.test(where)) order = [cur, ...others];
    else if (/^(en dernier|en bas)$/.test(where)) order = [...others, cur];
    else if (/^(après|sous|en dessous de|avant|au-dessus de|au dessus de)$/.test(where)) {
      const g = findDish(sections, m[3]!);
      if (g.kind !== "one") return notFound(`Déplace « ${d.name} » ${where}`, m[3]!, g);
      if (g.item.section !== s && g.item.section.key !== s.key) return no(`${d.name} et ${g.item.name} ne sont pas dans la même rubrique : écrivez « Déplace ${d.name} dans ${g.item.section.title ?? "…"} ».`);
      const k = others.findIndex((x) => x.ids[0] === g.item.ids[0]);
      order = [...others];
      order.splice(/^(après|sous|en dessous de)$/.test(where) ? k + 1 : k, 0, cur);
    } else {
      const target = findSection(sections, m[3]!);
      if (!target) return no(`Je ne trouve pas la rubrique « ${m[3]} ».`, sections.filter((x) => x.title && x !== s).slice(0, 6).map((x) => ({ label: x.title!, message: `Déplace « ${d.name} » dans ${x.title}` })));
      if (target === s) return no(`${d.name} est déjà dans ${s.title}.`);
      const texts = { name: d.lines[0]!.text, price: d.lines[0]!.prices[0] ? centsOf(d.lines[0]!.prices[0].text) : null, desc: d.lines.slice(1).map((l) => l.text).join(" ") || null };
      const trial = clone(st);
      removeDish(trial, items, s, cur);
      const fresh = readSections(items, trial).find((x) => x.key === target.key && x.page === target.page) ?? target;
      const err = addDish(trial, items, pageH, fresh, texts);
      if (err) return no(err);
      return ok(trial, `${d.name} passe de ${s.title ?? "sa rubrique"} à la fin de ${target.title}.`, trial.layout.added.slice(st.layout.added.length).map((a) => a.id));
    }
    if (order.every((x, k) => x.ids[0] === s.dishes[k]!.ids[0])) return no(`${d.name} est déjà à cette place.`);
    reorder(st, s, order);
    return ok(st, `${d.name} déplacé ${where}${m[3] ? ` ${m[3]}` : ""}.`, cur.ids);
  }

  return { state: null, reply: { text: `Je n'ai pas compris « ${c} ». Exemples : « Enlève le tartare », « Ajoute burger 18 € dans les plats », « Renomme X en Y », « croque à 13,50 », « +1 € sur les desserts », « Déplace X après Y ».` }, understood: false, changed: [] };
}

export const CHAT_EXAMPLES = ["Enlève …", "Ajoute … 15 € dans …", "Renomme … en …", "… à 12,50", "+1 € sur les desserts", "Déplace … après …"];
