"use client";
import { Img } from "@/components/ui/img";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useLatest } from "@/lib/react/use-latest";
import { downloadFile } from "@/lib/react/download";
import {
  Ban, Bold, CalendarDays, CircleAlert, CircleCheck, CircleHelp, Copy, ExternalLink, FileDown, Globe, History, Italic, Maximize2, MessageSquare, Minus, Move, Plus, Printer, QrCode, Redo2,
  RotateCcw, Save, ShieldCheck, Square, Trash2, TrendingUp, Type, Undo2, ZoomIn, ZoomOut,
} from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import {
  ROUNDINGS, SEASONS, bumpAllPrices, parseEuroChange, cleanEdits, cssFont, cssFontName, isEdited, isPrice, itemText,
  type CardEdits, type CardItem, type Rounding,
} from "@/lib/carte/rules";
import { applyCardChat, CHAT_EXAMPLES, type ChatChoice } from "@/lib/carte/chat";
import { ADDED_FROM, MAX_ADDED, MAX_SHAPES, SHAPE_FROM, allItems, cleanLayout, current, drawOps, isAddedId, styledFont, type CardLayout, type CardShape } from "@/lib/carte/layout";
import { checkMentions, mentionScore } from "@/lib/carte/mentions";
import { canSellOut, soldOutBoxes } from "@/lib/carte/sold-out";
import { PRESETS, scheduleLabel, type CardSchedule } from "@/lib/carte/schedule";
import { changePrices, priceSections, type PriceHistoryEntry } from "@/lib/carte/prices";
import { saveMenuCardAction, setMenuCardOnlineAction, setMenuCardScheduleAction, setMenuCardSoldOutAction } from "./actions";

type Page = { n: number; w: number; h: number; rotate: number };
export type CardEditorProps = {
  id: string; title: string; season: string; edits: CardEdits; layout: CardLayout; items: CardItem[]; pages: Page[]; canManage: boolean;
  /** Polices d'origine de la carte à essayer pour chaque police du PDF (v0.312). */
  fontStacks?: Record<string, string[]>;
  /** Carte en ligne (v0.379) : adresse publique et QR code, null = pas en ligne ; plats épuisés aujourd'hui. */
  publicUrl?: string | null;
  qr?: { d: string; size: number } | null;
  soldOut?: string[];
  /** Couleurs de Ma charte (v0.405), proposées en un clic pour les textes et les formes. */
  brandColors?: string[];
  /** Cartes de l'année (v0.404) : dates, carte du jour ?, derniers prix changés. */
  schedule?: CardSchedule | null;
  isToday?: boolean;
  priceHistory?: PriceHistoryEntry[];
};
type Tab = "message" | "dates" | "mentions" | "en-ligne" | "prix" | "historique";
const TABS: { k: Tab; label: string; icon: typeof MessageSquare }[] = [
  { k: "message", label: "Écrire", icon: MessageSquare },
  { k: "dates", label: "Dates", icon: CalendarDays },
  { k: "mentions", label: "Mentions", icon: ShieldCheck },
  { k: "en-ligne", label: "QR", icon: QrCode },
  { k: "prix", label: "Prix", icon: TrendingUp },
  { k: "historique", label: "Modifs", icon: History },
];
type ChatLine = { who: "moi" | "altair"; text: string; choices?: ChatChoice[]; undo?: boolean };
type Sel = { kind: "item" | "shape"; id: string } | null;
type Drag = { sel: NonNullable<Sel>; x: number; y: number; scale: number; moved: boolean; base: CardLayout; wasSelected: boolean };
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Déplace un texte ou une forme de (ddx, ddy) points à partir de la mise en page `base` (éditeur libre, v0.335). */
function moveIn(base: CardLayout, sel: NonNullable<Sel>, ddx: number, ddy: number): CardLayout {
  if (sel.kind === "shape") return { ...base, shapes: (base.shapes ?? []).map((sh) => (sh.id === sel.id ? { ...sh, x: r2(sh.x + ddx), y: r2(sh.y + ddy) } : sh)) };
  if (isAddedId(sel.id)) return { ...base, added: base.added.map((a) => (a.id === sel.id ? { ...a, x: r2(a.x + ddx), y: r2(a.y + ddy) } : a)) };
  return { ...base, moves: { ...base.moves, [sel.id]: r2((base.moves[sel.id] ?? 0) + ddy) }, dx: { ...(base.dx ?? {}), [sel.id]: r2((base.dx?.[sel.id] ?? 0) + ddx) } };
}

const small = "inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary = "inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10";
const pct = (v: number, of: number) => `${(v / of) * 100}%`;
/** Taille en unité de conteneur : la page s'affiche à la largeur disponible, les textes suivent. */
const cq = (pt: number, pageW: number) => `${(pt / pageW) * 100}cqw`;


export function CardEditor(p: CardEditorProps) {
  const [edits, setEdits] = useState<CardEdits>(p.edits);
  const [layout, setLayout] = useState<CardLayout>(p.layout);
  const [history, setHistory] = useState<{ edits: CardEdits; layout: CardLayout }[]>([]);
  // v0.312 : modifications annulées, que « Rétablir » remet ; vidée dès qu'une nouvelle modification est faite.
  const [future, setFuture] = useState<{ edits: CardEdits; layout: CardLayout }[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [ask, setAsk] = useState("");
  const [title, setTitle] = useState(p.title);
  const [season, setSeason] = useState(p.season);
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [percent, setPercent] = useState("3");
  const [unit, setUnit] = useState<"pct" | "eur">("pct");
  const [rounding, setRounding] = useState<Rounding>("0.1");
  const [msg, setMsg] = useState<{ tone: "success" | "danger" | "info"; text: string } | null>(null);
  const [saving, start] = useTransition();
  const [tab, setTab] = useState<Tab>(p.canManage ? "message" : "mentions");
  const [online, setOnline] = useState<string | null>(p.publicUrl ?? null);
  const [qr, setQr] = useState(p.qr ?? null);
  const [soldOut, setSoldOut] = useState<string[]>(p.soldOut ?? []);
  const [busy, startBusy] = useTransition();
  const [schedule, setSchedule] = useState<CardSchedule | null>(p.schedule ?? null);
  const [from, setFrom] = useState(p.schedule?.from ?? "");
  const [to, setTo] = useState(p.schedule?.to ?? "");
  const [yearly, setYearly] = useState(p.schedule?.yearly ?? true);
  const [scope, setScope] = useState("");
  // Éditeur libre (v0.335) : zoom, élément sélectionné, déplacement à la souris ou au doigt.
  const [zoom, setZoom] = useState(1);
  const [sel, setSel] = useState<Sel>(null);
  const drag = useRef<Drag | null>(null);
  const pageEls = useRef(new Map<number, HTMLDivElement>());
  const zoomBox = useRef<HTMLDivElement>(null);
  const snap = (e: CardEdits, l: CardLayout) => JSON.stringify({ e: cleanEdits(p.items, e), l: cleanLayout(p.items, l) });
  // Dernière version enregistrée : sert à savoir s'il reste des changements à enregistrer.
  const [saved, setSaved] = useState(() => JSON.stringify({ c: snap(p.edits, p.layout), t: p.title, s: p.season }));
  const dirty = JSON.stringify({ c: snap(edits, layout), t: title, s: season }) !== saved;
  const pageH = useMemo(() => Object.fromEntries(p.pages.map((pg) => [pg.n, pg.h])), [p.pages]);
  const every = useMemo(() => allItems(p.items, layout), [p.items, layout]);
  const byPage = useMemo(() => {
    const m = new Map<number, CardItem[]>();
    for (const it of every) m.set(it.page, [...(m.get(it.page) ?? []), it]);
    return m;
  }, [every]);
  const ops = useMemo(() => drawOps(p.items, edits, layout), [p.items, edits, layout]);
  const opById = useMemo(() => new Map(ops.texts.map((t) => [t.id, t])), [ops]);
  const changed = p.items.filter((it) => isEdited(it, edits));
  const mentions = useMemo(() => checkMentions(every.map((it) => current(it, edits, layout).text)), [every, edits, layout]);
  const mentionCount = mentionScore(mentions);
  const soldBoxes = useMemo(() => (online ? soldOutBoxes(p.items, edits, layout, soldOut) : []), [online, p.items, edits, layout, soldOut]);
  const priceCount = p.items.filter((it) => isPrice(itemText(it, edits))).length;
  const chatEnd = useRef<HTMLDivElement>(null);
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: "nearest" }); }, [chat]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const open = (it: CardItem) => { if (!p.canManage) return; setActive(it.id); setDraft(itemText(it, edits)); };
  const remember = () => { setHistory((h) => [...h.slice(-49), { edits, layout }]); setFuture([]); };
  const commit = () => {
    if (!active) return;
    const v = draft.replace(/\s+/g, " ").trim();
    remember();
    if (isAddedId(active)) {
      setLayout((l) => ({ ...l, added: l.added.map((a) => (a.id === active ? { ...a, text: v } : a)) }));
    } else {
      const it = p.items.find((i) => i.id === active)!;
      setEdits((e) => { const n = { ...e }; if (v === it.text) delete n[it.id]; else n[it.id] = v; return n; });
    }
    setActive(null);
  };
  const reset = (id: string) => { remember(); setEdits((e) => { const n = { ...e }; delete n[id]; return n; }); };
  const undo = () => {
    const last = history.at(-1);
    if (!last) return;
    setFuture((f) => [...f.slice(-49), { edits, layout }]);
    setEdits(last.edits); setLayout(last.layout); setHistory((h) => h.slice(0, -1));
    setActive(null);
  };
  const redo = () => {
    const next = future.at(-1);
    if (!next) return;
    setHistory((h) => [...h.slice(-49), { edits, layout }]);
    setEdits(next.edits); setLayout(next.layout); setFuture((f) => f.slice(0, -1));
    setActive(null);
  };
  const nudge = (ddx: number, ddy: number) => {
    if (!sel || !p.canManage || active) return false;
    remember(); setLayout((l) => moveIn(l, sel, ddx, ddy)); return true;
  };
  const keys = useLatest({ undo, redo, nudge, deselect: () => setSel(null) });

  /* ───── Éditeur libre (v0.335) ───── */
  const selItem = sel?.kind === "item" ? every.find((i) => i.id === sel.id) ?? null : null;
  const selShape = sel?.kind === "shape" ? (layout.shapes ?? []).find((x) => x.id === sel.id) ?? null : null;
  const startDrag = (e: React.PointerEvent, target: NonNullable<Sel>, page: number) => {
    if (!p.canManage || active || e.button !== 0) return;
    const el = pageEls.current.get(page);
    const pg = p.pages.find((x) => x.n === page);
    if (!el || !pg) return;
    const wasSelected = sel?.kind === target.kind && sel.id === target.id;
    setSel(target);
    // Au doigt, seul un élément déjà sélectionné se déplace (sinon le doigt fait défiler la page).
    if (e.pointerType !== "mouse" && !wasSelected) return;
    drag.current = { sel: target, x: e.clientX, y: e.clientY, scale: pg.w / el.getBoundingClientRect().width, moved: false, base: layout, wasSelected };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const px = e.clientX - d.x, py = e.clientY - d.y;
    if (!d.moved && Math.hypot(px, py) < 4) return;
    if (!d.moved) { d.moved = true; remember(); }
    setLayout(moveIn(d.base, d.sel, px * d.scale, py * d.scale));
  };
  const endDrag = (it?: CardItem) => {
    const d = drag.current;
    drag.current = null;
    // Clic sans déplacement sur un texte déjà sélectionné : modifier son texte.
    if (d && !d.moved && d.wasSelected && it) open(it);
  };
  const nextAddedId = (page: number) => `p${page}-${Math.max(ADDED_FROM - 1, ...layout.added.map((a) => Number(a.id.split("-")[1]))) + 1}`;
  const addText = () => {
    if (layout.added.length >= MAX_ADDED) { setMsg({ tone: "danger", text: `${MAX_ADDED} textes ajoutés au plus.` }); return; }
    const page = (selItem ?? selShape)?.page ?? p.pages[0]?.n ?? 1;
    const pg = p.pages.find((x) => x.n === page)!;
    const model = selItem;
    const size = model ? (opById.get(model.id)?.size ?? model.size) : 14;
    const it: CardItem = { id: nextAddedId(page), page, x: r2(pg.w * 0.3), y: r2(pg.h * 0.5), w: r2(pg.w * 0.4), size, font: model ? styledFont(model, layout) : { serif: false, bold: false, italic: false },
      color: model ? layout.style?.[model.id]?.color ?? model.color : "#000000", bg: model?.bg ?? "#ffffff", text: "Nouveau texte" };
    remember();
    setLayout((l) => ({ ...l, added: [...l.added, it] }));
    setSel({ kind: "item", id: it.id }); setActive(it.id); setDraft(it.text);
  };
  const addShape = (kind: CardShape["kind"]) => {
    const shapes = layout.shapes ?? [];
    if (shapes.length >= MAX_SHAPES) { setMsg({ tone: "danger", text: `${MAX_SHAPES} formes au plus.` }); return; }
    const page = (selItem ?? selShape)?.page ?? p.pages[0]?.n ?? 1;
    const pg = p.pages.find((x) => x.n === page)!;
    const n = Math.max(SHAPE_FROM - 1, ...shapes.map((x) => Number(x.id.split("-")[1]))) + 1;
    const sh: CardShape = kind === "trait"
      ? { id: `s${page}-${n}`, page, kind, x: r2(pg.w * 0.25), y: r2(pg.h * 0.5), w: r2(pg.w * 0.5), h: 1, color: "#000000" }
      : { id: `s${page}-${n}`, page, kind, x: r2(pg.w * 0.35), y: r2(pg.h * 0.45), w: r2(pg.w * 0.3), h: r2(pg.h * 0.06), color: "#ffffff" };
    remember();
    setLayout((l) => ({ ...l, shapes: [...(l.shapes ?? []), sh] }));
    setSel({ kind: "shape", id: sh.id });
  };
  /** Ajoute une mention obligatoire en bas de la dernière page, centrée, dans le style le plus courant de la carte. */
  const addMention = (text: string) => {
    if (layout.added.length >= MAX_ADDED) { setMsg({ tone: "danger", text: `${MAX_ADDED} textes ajoutés au plus.` }); return; }
    const pg = p.pages.at(-1);
    if (!pg) return;
    const onPage = p.items.filter((i) => i.page === pg.n && !isPrice(i.text));
    const count = (k: (i: CardItem) => string) => { const m = new Map<string, number>(); for (const i of onPage) m.set(k(i), (m.get(k(i)) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1])[0]?.[0]; };
    const color = count((i) => i.color) ?? "#333333";
    const model = onPage.find((i) => i.color === color && !i.font.bold) ?? onPage[0];
    const size = Math.max(7, Math.min(10, Math.round(pg.w / 70)));
    const stacked = layout.added.filter((a) => a.page === pg.n && a.y > pg.h - 80).length;
    const it: CardItem = { id: nextAddedId(pg.n), page: pg.n, x: r2(pg.w * 0.1), y: r2(pg.h - 16 - stacked * size * 1.5), w: r2(pg.w * 0.8), size,
      font: { serif: model?.font.serif ?? false, bold: false, italic: true, ...(model?.font.ref ? { ref: model.font.ref } : {}) }, color, bg: "#ffffff", text, align: "center" };
    remember();
    setLayout((l) => ({ ...l, added: [...l.added, it] }));
    setSel({ kind: "item", id: it.id });
    setMsg({ tone: "info", text: "Mention ajoutée en bas de la dernière page. Vérifiez puis enregistrez." });
  };
  const goOnline = (on: boolean) => {
    if (!on && !window.confirm("Retirer la carte en ligne ? Les QR codes déjà imprimés ne marcheront plus.")) return;
    startBusy(async () => {
      const r = await setMenuCardOnlineAction(p.id, on);
      if (!r.ok) { setMsg({ tone: "danger", text: r.message }); return; }
      setOnline(r.url); setQr(r.qr);
      setMsg({ tone: "success", text: on ? "La carte est en ligne. Imprimez le QR code pour vos tables." : "La carte n'est plus en ligne." });
    });
  };
  const markSoldOut = (itemId: string, on: boolean) => startBusy(async () => {
    const r = await setMenuCardSoldOutAction(p.id, itemId, on);
    if (!r.ok) { setMsg({ tone: "danger", text: r.message }); return; }
    setSoldOut(r.ids);
  });
  const setShape = (id: string, patch: Partial<CardShape>) => { remember(); setLayout((l) => ({ ...l, shapes: (l.shapes ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x)) })); };
  const setStyle = (it: CardItem, patch: { size?: number; color?: string; bold?: boolean; italic?: boolean }) => {
    remember();
    if (isAddedId(it.id)) {
      setLayout((l) => ({ ...l, added: l.added.map((a) => (a.id === it.id ? { ...a, ...(patch.size ? { size: patch.size } : {}), ...(patch.color ? { color: patch.color } : {}),
        font: { ...a.font, ...(patch.bold !== undefined ? { bold: patch.bold } : {}), ...(patch.italic !== undefined ? { italic: patch.italic } : {}) } } : a)) }));
    } else setLayout((l) => ({ ...l, style: { ...(l.style ?? {}), [it.id]: { ...(l.style?.[it.id] ?? {}), ...patch } } }));
  };
  const removeSel = () => {
    if (!sel) return;
    remember();
    if (sel.kind === "shape") setLayout((l) => ({ ...l, shapes: (l.shapes ?? []).filter((x) => x.id !== sel.id) }));
    else if (isAddedId(sel.id)) setLayout((l) => ({ ...l, added: l.added.filter((a) => a.id !== sel.id) }));
    else setEdits((e) => ({ ...e, [sel.id]: "" }));
    setSel(null);
  };
  const duplicateSel = () => {
    if (selShape) {
      const shapes = layout.shapes ?? [];
      if (shapes.length >= MAX_SHAPES) return;
      const n = Math.max(SHAPE_FROM - 1, ...shapes.map((x) => Number(x.id.split("-")[1]))) + 1;
      const c = { ...selShape, id: `s${selShape.page}-${n}`, y: r2(selShape.y + Math.max(selShape.h, 6) + 4) };
      remember(); setLayout((l) => ({ ...l, shapes: [...(l.shapes ?? []), c] })); setSel({ kind: "shape", id: c.id });
    } else if (selItem) {
      if (layout.added.length >= MAX_ADDED) return;
      const op = opById.get(selItem.id);
      const cur = current(selItem, edits, layout);
      const c: CardItem = { ...selItem, id: nextAddedId(selItem.page), x: op?.x ?? cur.x, y: r2(cur.y + (op?.size ?? selItem.size) * 1.4), size: op?.size ?? selItem.size,
        font: styledFont(selItem, layout), color: op?.color ?? selItem.color, text: cur.text, align: undefined, room: undefined };
      remember(); setLayout((l) => ({ ...l, added: [...l.added, c] })); setSel({ kind: "item", id: c.id });
    }
  };
  const restoreSel = () => {
    if (!selItem || isAddedId(selItem.id)) return;
    const id = selItem.id;
    remember();
    setEdits((e) => { const n = { ...e }; delete n[id]; return n; });
    setLayout((l) => {
      const moves = { ...l.moves }, dx = { ...(l.dx ?? {}) }, style = { ...(l.style ?? {}) };
      delete moves[id]; delete dx[id]; delete style[id];
      return { ...l, moves, dx, style };
    });
  };
  useEffect(() => {
    if (!p.canManage) return;
    // Ctrl+Z / Cmd+Z annule, Ctrl+Y ou Ctrl+Maj+Z rétablit (hors champ de saisie, qui garde son propre retour arrière).
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || el?.closest("input, textarea, select, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); keys.current.undo(); }
      else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); keys.current.redo(); }
    };
    // Flèches : déplacer l'élément sélectionné d'un point (dix avec Maj) ; Échap : le désélectionner.
    const onArrow = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.closest("input, textarea, select, [contenteditable]")) return;
      const step = e.shiftKey ? 10 : 1;
      const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[e.key];
      if (d && keys.current.nudge(d[0], d[1])) e.preventDefault();
      if (e.key === "Escape") keys.current.deselect();
    };
    window.addEventListener("keydown", onArrow);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keydown", onArrow); };
  }, [p.canManage, keys]);
  useEffect(() => {
    // Ctrl + molette (ou pincement sur un pavé tactile) : zoom de la carte.
    const el = zoomBox.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(3, Math.max(0.5, Math.round((z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)) * 100) / 100)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const faces = useMemo(() => [...new Set(Object.values(p.fontStacks ?? {}).flat())].map((ref) =>
    `@font-face{font-family:"${cssFontName(ref)}";src:url("/ma-carte/${p.id}/police?ref=${encodeURIComponent(ref)}") format("truetype");font-weight:100 900;font-style:normal italic;font-display:swap}`).join(""), [p.fontStacks, p.id]);
  const send = (text: string) => {
    const t = text.replace(/\s+/g, " ").trim();
    if (!t) return;
    const r = applyCardChat(p.items, pageH, { edits, layout }, t);
    const did = r.changed.length > 0;
    if (did) { remember(); setEdits(r.state.edits); setLayout(r.state.layout); }
    setChat((c) => [...c, { who: "moi", text: t }, ...r.replies.map((x, k) => ({ who: "altair" as const, text: x.text, choices: x.choices, undo: did && k === r.replies.length - 1 }))]);
    setAsk("");
  };

  const save = () => start(async () => {
    const clean = cleanEdits(p.items, edits);
    const lay = cleanLayout(p.items, layout);
    const r = await saveMenuCardAction(p.id, { edits: clean, layout: lay, title, season });
    if (r.status === "success") { setSaved(JSON.stringify({ c: snap(clean, lay), t: title, s: season })); setEdits(clean); setLayout(lay); }
    setMsg({ tone: r.status === "success" ? "success" : "danger", text: r.message ?? "" });
  });
  const sections = useMemo(() => priceSections(p.items, { edits, layout }), [p.items, edits, layout]);
  const saveDates = (input: { preset?: string; from?: string; to?: string; yearly?: boolean }) => startBusy(async () => {
    const r = await setMenuCardScheduleAction(p.id, input);
    if (!r.ok) { setMsg({ tone: "danger", text: r.message }); return; }
    setSchedule(r.schedule); setFrom(r.schedule?.from ?? ""); setTo(r.schedule?.to ?? ""); setYearly(r.schedule?.yearly ?? true);
    setMsg({ tone: "success", text: r.schedule ? `Dates : ${scheduleLabel(r.schedule)}` : "Toute l'année." });
  });
  /** Une rubrique choisie : seuls ses prix changent (v0.404). */
  const scoped = (change: { euroCents: number } | { percentTenths: number }) => {
    if (!scope) return null;
    const c = changePrices(p.items, { edits, layout }, scope, change, rounding);
    return { edits: c.state.edits, layout: c.state.layout, changed: c.changed };
  };
  const bump = () => {
    let r: { edits: CardEdits; changed: number; layout?: CardLayout };
    if (unit === "eur") {
      const cents = parseEuroChange(percent);
      if (cents === null) { setMsg({ tone: "danger", text: "Indiquez un montant en euros entre -100 et +100, par exemple 1, 2 ou -0,50." }); return; }
      r = scoped({ euroCents: cents }) ?? bumpAllPrices(p.items, edits, { euroCents: cents }, rounding);
    } else {
      const m = /^([+-]?)(\d{1,2})(?:[.,](\d))?$/.exec(percent.replace(/−/g, "-").replace(/\s|%/g, ""));
      const tenths = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 10 + Number(m[3] ?? 0)) : 0;
      if (!m || tenths === 0 || Math.abs(tenths) > 500) { setMsg({ tone: "danger", text: "Indiquez un pourcentage entre -50 et +50, par exemple 3 ou 2,5." }); return; }
      r = scoped({ percentTenths: tenths }) ?? bumpAllPrices(p.items, edits, tenths, rounding);
    }
    if (r.layout && r.changed) { remember(); setLayout(r.layout); setEdits(r.edits); setMsg({ tone: "info", text: `${r.changed} prix modifié${r.changed > 1 ? "s" : ""}. Vérifiez puis enregistrez.` }); return; }
    if (!r.changed) { setMsg({ tone: "danger", text: "Aucun prix reconnu sur cette carte (un prix est un texte seul comme « 12 € » ou « 9,50 »)." }); return; }
    remember();
    setEdits(r.edits);
    setMsg({ tone: "info", text: `${r.changed} prix modifié${r.changed > 1 ? "s" : ""}. Vérifiez puis enregistrez.` });
  };
  const download = () => start(async () => {
    if (dirty && p.canManage) {
      const clean = cleanEdits(p.items, edits);
      const lay = cleanLayout(p.items, layout);
      const r = await saveMenuCardAction(p.id, { edits: clean, layout: lay, title, season });
      if (r.status !== "success") { setMsg({ tone: "danger", text: r.message ?? "" }); return; }
      setSaved(JSON.stringify({ c: snap(clean, lay), t: title, s: season }));
    }
    downloadFile(`/ma-carte/${p.id}/pdf`);
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-3">
        {faces && <style>{faces}</style>}
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 bg-canvas/95 py-1 backdrop-blur" data-card-history>
          {p.canManage && <>
            <button type="button" className={small} onClick={undo} disabled={!history.length} title="Annuler (Ctrl+Z)" data-card-undo-bar><Undo2 className="size-4" aria-hidden />Annuler</button>
            <button type="button" className={small} onClick={redo} disabled={!future.length} title="Rétablir (Ctrl+Y)" data-card-redo><Redo2 className="size-4" aria-hidden />Rétablir</button>
            <span className="mx-1 h-6 w-px bg-border" aria-hidden />
            <button type="button" className={small} onClick={addText} data-card-add="texte"><Type className="size-4" aria-hidden />Texte</button>
            <button type="button" className={small} onClick={() => addShape("trait")} data-card-add="trait"><Minus className="size-4" aria-hidden />Trait</button>
            <button type="button" className={small} onClick={() => addShape("rect")} data-card-add="rect" title="Rectangle plein, par exemple pour cacher une partie de la carte"><Square className="size-4" aria-hidden />Rectangle</button>
            <span className="mx-1 h-6 w-px bg-border" aria-hidden />
          </>}
          <div className="flex items-center gap-1" role="group" aria-label="Zoom" data-card-zoom-bar>
            <button type="button" className={small} aria-label="Zoom arrière" onClick={() => setZoom((z) => ZOOMS.slice().reverse().find((v) => v < z - 0.01) ?? 0.5)} disabled={zoom <= 0.5}><ZoomOut className="size-4" aria-hidden /></button>
            <span className="w-14 text-center text-sm font-semibold tabular-nums" data-card-zoom>{Math.round(zoom * 100)} %</span>
            <button type="button" className={small} aria-label="Zoom avant" onClick={() => setZoom((z) => ZOOMS.find((v) => v > z + 0.01) ?? 3)} disabled={zoom >= 3}><ZoomIn className="size-4" aria-hidden /></button>
            <button type="button" className={small} onClick={() => setZoom(1)} disabled={zoom === 1} title="Toute la largeur"><Maximize2 className="size-4" aria-hidden />Ajuster</button>
          </div>
          {p.canManage && <p className="w-full text-xs text-muted">Cliquez sur un texte pour le choisir, glissez-le pour le déplacer (flèches du clavier : au point près), cliquez encore pour changer le texte. Ctrl + molette : zoom.</p>}
        </div>
        <div ref={zoomBox} className="max-h-[calc(100vh-9rem)] overflow-auto rounded-md" data-card-scroll onPointerDown={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
          <div className="space-y-4" style={{ width: `${zoom * 100}%` }} data-card-pages>
        {p.pages.map((pg) => (
          <div key={pg.n} ref={(el) => { if (el) pageEls.current.set(pg.n, el); else pageEls.current.delete(pg.n); }}
            className="relative w-full overflow-hidden rounded-md border border-border bg-white shadow-sm" style={{ containerType: "inline-size", aspectRatio: `${pg.w} / ${pg.h}` }} data-card-page={pg.n}
            onPointerDown={(e) => { if ((e.target as HTMLElement).tagName === "IMG") setSel(null); }}>
            <Img src={`/ma-carte/${p.id}/page/${pg.n}`} alt={`Page ${pg.n} de la carte d'origine`} className="absolute inset-0 h-full w-full select-none" draggable={false} />
            {ops.masks.filter((m) => m.page === pg.n).map((m, k) => (
              <span key={`m${k}`} aria-hidden className="absolute" style={{ left: pct(m.x, pg.w), top: pct(m.y, pg.h), width: pct(m.w, pg.w), height: pct(m.h, pg.h), background: m.color }} />
            ))}
            {ops.shapes.filter((x) => x.page === pg.n).map((x) => {
              const on = sel?.kind === "shape" && sel.id === x.id;
              return (
                <div key={x.id} role={p.canManage ? "button" : undefined} aria-label={x.kind === "trait" ? "Trait" : "Rectangle"} data-card-shape={x.kind}
                  onPointerDown={(e) => startDrag(e, { kind: "shape", id: x.id }, pg.n)} onPointerMove={onDrag} onPointerUp={() => endDrag()} onPointerCancel={() => { drag.current = null; }}
                  className={`absolute ${p.canManage ? "cursor-move" : ""} ${on ? "outline outline-2 outline-offset-2 outline-accent" : p.canManage ? "hover:outline hover:outline-1 hover:outline-accent/60" : ""}`}
                  style={{ left: pct(x.x, pg.w), top: pct(x.y, pg.h), width: pct(x.w, pg.w), height: `max(${pct(x.h, pg.h)}, 1px)`, background: x.color, touchAction: on ? "none" : undefined }} />
              );
            })}
            {ops.texts.filter((t) => t.page === pg.n).map((t) => (
              <span key={`t${t.id}`} aria-hidden data-card-drawn={t.state}
                className={`pointer-events-none absolute whitespace-nowrap rounded-[2px] ${t.state === "added" ? "bg-success/15 ring-1 ring-success/50" : t.state === "edited" ? "bg-accent/10 ring-1 ring-accent/40" : ""}`}
                style={{ left: cq(t.x, pg.w), top: cq(t.y - t.size * 0.86, pg.w), color: t.color, ...cssFont(t.font, p.fontStacks), fontSize: cq(t.size, pg.w), lineHeight: 1 }}>
                {t.text}
              </span>
            ))}
            {(byPage.get(pg.n) ?? []).map((it) => {
              const cur = current(it, edits, layout);
              if (!cur.text.trim() && active !== it.id) return null;
              const op = opById.get(it.id);
              const x = op?.x ?? cur.x, y = op?.y ?? cur.y, size = op?.size ?? it.size, w = Math.max(op?.width ?? it.w, size);
              const box = { x: x - size * 0.12, y: y - size * 0.92, w: w + size * 0.24, h: size * 1.18 };
              if (active === it.id) {
                const iw = Math.max(box.w, size * 8);
                const left = Math.max(0, it.align === "right" ? box.x + box.w - iw : it.align === "center" ? box.x + box.w / 2 - iw / 2 : box.x);
                const font = op?.font ?? styledFont(it, layout);
                return (
                  <input key={it.id} autoFocus value={draft} maxLength={300} aria-label="Texte de la carte"
                    onChange={(e) => setDraft(e.target.value)} onBlur={commit}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape") { e.preventDefault(); setActive(null); } }}
                    className="absolute z-10 rounded-sm border-0 px-0 outline outline-2 outline-accent"
                    style={{ left: pct(left, pg.w), top: pct(box.y, pg.h), width: pct(Math.min(iw, pg.w - left), pg.w), height: pct(box.h, pg.h), background: it.bg, color: op?.color ?? it.color,
                      ...cssFont(font, p.fontStacks), fontSize: cq(size, pg.w), lineHeight: 1, textAlign: it.align ?? "left" }} />
                );
              }
              const on = sel?.kind === "item" && sel.id === it.id;
              return (
                <button key={it.id} type="button" disabled={!p.canManage} title={p.canManage ? (on ? "Glisser pour déplacer, cliquer pour changer le texte" : "Choisir ce texte") : undefined} data-card-item={cur.text}
                  onPointerDown={(e) => startDrag(e, { kind: "item", id: it.id }, pg.n)} onPointerMove={onDrag} onPointerUp={() => endDrag(it)} onPointerCancel={() => { drag.current = null; }}
                  onDoubleClick={() => open(it)}
                  className={`absolute block rounded-[2px] bg-transparent p-0 ${p.canManage ? (on ? "cursor-move outline outline-2 outline-offset-1 outline-accent" : "cursor-pointer hover:outline hover:outline-2 hover:outline-accent/60") : "cursor-default"}`}
                  style={{ left: pct(box.x, pg.w), top: pct(box.y, pg.h), width: pct(box.w, pg.w), height: pct(box.h, pg.h), touchAction: on ? "none" : undefined }} />
              );
            })}
            {soldBoxes.filter((b) => b.page === pg.n).map((b) => (
              <span key={`so${b.id}`} aria-hidden className="pointer-events-none absolute" data-card-sold-out-mark style={{ left: pct(b.x, pg.w), top: pct(b.y, pg.h), width: pct(b.w, pg.w), height: pct(b.h, pg.h) }}>
                <span className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-danger" />
                <span className="absolute left-full top-1/2 ml-1 -translate-y-1/2 whitespace-nowrap rounded-full bg-danger px-1.5 text-[10px] font-bold uppercase leading-4 text-white">Épuisé</span>
              </span>
            ))}
            {pg.rotate % 360 !== 0 && <p className="absolute inset-x-0 bottom-0 bg-white/90 p-2 text-xs text-muted">Page tournée : ses textes ne sont pas modifiables.</p>}
          </div>
        ))}
          </div>
        </div>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
          <div><Label htmlFor="carte-titre">Nom de la carte</Label>
            <Input id="carte-titre" value={title} maxLength={120} disabled={!p.canManage} onChange={(e) => setTitle(e.target.value)} /></div>
          <div><Label htmlFor="carte-saison">Saison</Label>
            <Select id="carte-saison" value={season} disabled={!p.canManage} onChange={(e) => setSeason(e.target.value)}>
              <option value="">Toute l&apos;année</option>{Object.entries(SEASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select></div>
          <div className="flex flex-wrap gap-2">
            {p.canManage && <button type="button" className={primary} onClick={save} disabled={saving || !dirty}><Save className="size-4" aria-hidden />{saving ? "Enregistrement…" : dirty ? "Enregistrer" : "Enregistrée"}</button>}
            <button type="button" className={small} onClick={download} disabled={saving}><FileDown className="size-4" aria-hidden />PDF à imprimer</button>
          </div>
          {msg && <Alert tone={msg.tone} title={msg.text} />}
        </div>
        {p.canManage && (selItem || selShape) && (
          <div className="space-y-3 rounded-[var(--radius-card)] border border-accent/40 bg-surface p-4 shadow-xs" data-card-selected={sel?.kind}>
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-sm font-semibold"><Move className="size-4" aria-hidden />{selShape ? (selShape.kind === "trait" ? "Trait" : "Rectangle") : "Texte choisi"}</p>
              <button type="button" className="text-xs font-semibold text-muted hover:text-fg" onClick={() => setSel(null)}>Fermer</button>
            </div>
            {selItem && (() => {
              const op = opById.get(selItem.id);
              const size = op?.size ?? selItem.size;
              const font = op?.font ?? styledFont(selItem, layout);
              const color = op?.color ?? layout.style?.[selItem.id]?.color ?? selItem.color;
              const toggle = (on: boolean) => `${small} ${on ? "border-accent bg-accent-soft" : ""}`;
              return <>
                <p className="truncate text-sm" data-card-selected-text>« {current(selItem, edits, layout).text} »</p>
                <button type="button" className={small} onClick={() => open(selItem)}><Type className="size-4" aria-hidden />Changer le texte</button>
                {online && canSellOut(current(selItem, edits, layout).text) && (soldOut.includes(selItem.id)
                  ? <button type="button" className={`${small} border-danger/50 bg-danger/5 text-danger`} onClick={() => markSoldOut(selItem.id, false)} disabled={busy} data-card-sold-out="on"><Ban className="size-4" aria-hidden />Épuisé : remettre</button>
                  : <button type="button" className={small} onClick={() => markSoldOut(selItem.id, true)} disabled={busy} data-card-sold-out="off" title="Barré sur la carte en ligne jusqu'à ce soir minuit"><Ban className="size-4" aria-hidden />Épuisé aujourd&apos;hui</button>)}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted">Taille</span>
                  <button type="button" className={small} aria-label="Plus petit" onClick={() => setStyle(selItem, { size: Math.max(4, r2(size - 1)) })}><Minus className="size-4" aria-hidden /></button>
                  <span className="w-12 text-center text-sm tabular-nums" data-card-size>{String(Math.round(size * 10) / 10).replace(".", ",")}</span>
                  <button type="button" className={small} aria-label="Plus grand" onClick={() => setStyle(selItem, { size: Math.min(200, r2(size + 1)) })}><Plus className="size-4" aria-hidden /></button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" className={toggle(font.bold)} aria-pressed={font.bold} onClick={() => setStyle(selItem, { bold: !font.bold })}><Bold className="size-4" aria-hidden />Gras</button>
                  <button type="button" className={toggle(font.italic)} aria-pressed={font.italic} onClick={() => setStyle(selItem, { italic: !font.italic })}><Italic className="size-4" aria-hidden />Italique</button>
                  <label className="inline-flex items-center gap-1.5 text-xs text-muted">Couleur<input type="color" value={color} onChange={(e) => setStyle(selItem, { color: e.target.value })} className="h-9 w-10 cursor-pointer rounded border border-border bg-surface" /></label>
                  <BrandDots colors={p.brandColors} current={color} pick={(c) => setStyle(selItem, { color: c })} />
                </div>
              </>;
            })()}
            {selShape && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-muted">Largeur (pt)<Input type="number" min={1} max={2000} value={selShape.w} onChange={(e) => { const v = Number(e.target.value); if (v >= 1) setShape(selShape.id, { w: v }); }} /></label>
                <label className="text-xs text-muted">{selShape.kind === "trait" ? "Épaisseur (pt)" : "Hauteur (pt)"}<Input type="number" min={0.2} step={selShape.kind === "trait" ? 0.5 : 1} max={2000} value={selShape.h} onChange={(e) => { const v = Number(e.target.value); if (v >= 0.2) setShape(selShape.id, { h: v }); }} /></label>
                <div className="col-span-2 flex flex-wrap items-center gap-1.5"><label className="inline-flex items-center gap-1.5 text-xs text-muted">Couleur<input type="color" value={selShape.color} onChange={(e) => setShape(selShape.id, { color: e.target.value })} className="h-9 w-10 cursor-pointer rounded border border-border bg-surface" /></label>
                  <BrandDots colors={p.brandColors} current={selShape.color} pick={(c) => setShape(selShape.id, { color: c })} /></div>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
              <button type="button" className={small} onClick={duplicateSel}><Copy className="size-4" aria-hidden />Dupliquer</button>
              {selItem && !isAddedId(selItem.id) && <button type="button" className={small} onClick={restoreSel}><RotateCcw className="size-4" aria-hidden />D&apos;origine</button>}
              <button type="button" className={`${small} text-danger`} onClick={removeSel} data-card-remove><Trash2 className="size-4" aria-hidden />Supprimer</button>
            </div>
          </div>
        )}
        <div className="grid grid-flow-col auto-cols-fr gap-1 rounded-[12px] border border-border bg-surface-2 p-1" role="tablist" aria-label="Outils de la carte" data-card-tabs>
          {TABS.filter((t) => p.canManage || t.k === "mentions" || t.k === "historique").map((t) => (
            <button key={t.k} type="button" role="tab" aria-selected={tab === t.k} onClick={() => setTab(t.k)} data-card-tab={t.k}
              className={`relative flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-[9px] px-1 py-1.5 text-[11px] font-semibold ${tab === t.k ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"}`}>
              <t.icon className="size-4" aria-hidden /><span className="max-w-full truncate">{t.label}</span>
              {t.k === "mentions" && mentionCount.missing > 0 && <span className="absolute right-1 top-1 rounded-full bg-danger px-1.5 text-[10px] leading-4 text-white" data-card-mentions-missing>{mentionCount.missing}</span>}
              {t.k === "en-ligne" && online && <span className="absolute right-2 top-1.5 size-2 rounded-full bg-success" aria-label="en ligne" />}
            </button>
          ))}
        </div>
        {tab === "message" && p.canManage && (
          <div className="flex flex-col rounded-[var(--radius-card)] border border-border bg-surface shadow-xs" data-card-chat>
            <div className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
              <p className="flex items-center gap-1.5 text-sm font-semibold"><MessageSquare className="size-4" aria-hidden />Modifier par message</p>
              <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-fg disabled:opacity-40" onClick={undo} disabled={!history.length} data-card-undo><Undo2 className="size-3.5" aria-hidden />Annuler</button>
            </div>
            <div className="max-h-80 space-y-2 overflow-auto px-4 py-3 text-sm" aria-live="polite">
              {chat.length === 0 && <p className="text-xs text-muted">Écrivez ce qu&apos;il faut changer : retirer ou ajouter un plat, un prix, un nom, l&apos;ordre. La carte change tout de suite ; rien n&apos;est gardé avant « Enregistrer ».</p>}
              {chat.map((c, k) => (
                <div key={k} className={c.who === "moi" ? "ml-8 rounded-2xl rounded-br-sm bg-accent px-3 py-2 text-white" : "mr-6 space-y-2 rounded-2xl rounded-bl-sm bg-surface-2 px-3 py-2"} data-card-reply={c.who === "altair" ? "" : undefined}>
                  <p>{c.text}</p>
                  {c.choices && <div className="flex flex-wrap gap-1.5">{c.choices.map((ch) => <button key={ch.message} type="button" className="rounded-lg border border-accent bg-surface px-2 py-1 text-xs font-semibold text-accent hover:bg-accent-soft" onClick={() => send(ch.message)}>{ch.label}</button>)}</div>}
                </div>
              ))}
              <div ref={chatEnd} />
            </div>
            <div className="space-y-2 border-t border-border px-4 py-3">
              <div className="flex flex-wrap gap-1.5">{CHAT_EXAMPLES.map((ex) => <button key={ex} type="button" className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] text-muted hover:text-fg" onClick={() => setAsk(ex.replace(/…/g, "").replace(/\s+/g, " ").trim() + " ")}>{ex}</button>)}</div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(ask); }}>
                <label htmlFor="carte-msg" className="sr-only">Votre modification</label>
                <input id="carte-msg" value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ex. Enlève le tartare de saumon" maxLength={400} autoComplete="off"
                  className="h-11 min-w-0 flex-1 rounded-[10px] border border-border bg-surface px-3 text-sm lg:h-10" />
                <button type="submit" className={primary} disabled={!ask.trim()}>Envoyer</button>
              </form>
              <p className="text-[11px] text-muted">Surligné à l&apos;écran seulement (jamais dans le PDF) : bleu = modifié, vert = ajouté.</p>
            </div>
          </div>
        )}
        {tab === "dates" && p.canManage && (
          <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs" data-card-dates>
            <p className="flex items-center gap-1.5 text-sm font-semibold"><CalendarDays className="size-4" aria-hidden />Dates
              {p.isToday && <span className="ml-auto rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success" data-card-today>Aujourd&apos;hui</span>}
            </p>
            <p className="text-xs text-muted" data-card-schedule>{schedule ? scheduleLabel(schedule) : "Toute l'année"}</p>
            <div className="grid grid-cols-3 gap-1.5">
              {PRESETS.map((pr) => (
                <button key={pr.key} type="button" className="h-10 rounded-[10px] border border-border bg-surface text-xs font-semibold hover:border-accent hover:bg-accent-soft disabled:opacity-50" onClick={() => saveDates({ preset: pr.key })} disabled={busy} data-card-preset={pr.key}>{pr.label}</button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label htmlFor="carte-du">Du</Label><Input id="carte-du" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
              <div><Label htmlFor="carte-au">Au</Label><Input id="carte-au" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--accent)]" checked={yearly} onChange={(e) => setYearly(e.target.checked)} />Chaque année</label>
            <div className="flex gap-2">
              <button type="button" className={primary} onClick={() => saveDates({ from, to, yearly })} disabled={busy || !from || !to} data-card-dates-save>OK</button>
              {schedule && <button type="button" className={small} onClick={() => saveDates({})} disabled={busy} data-card-dates-clear>Toute l&apos;année</button>}
            </div>
            <p className="text-[11px] text-muted">Le QR des tables et Google montrent tout seuls la carte du jour.</p>
          </div>
        )}
        {tab === "mentions" && (
          <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs" data-card-mentions>
            <div>
              <p className="flex items-center gap-1.5 text-sm font-semibold"><ShieldCheck className="size-4" aria-hidden />Mentions obligatoires</p>
              <p className="mt-1 text-xs text-muted">ALTAIR relit la carte telle qu&apos;elle sera imprimée. C&apos;est une aide : vous restez responsable de vos mentions (règles DGCCRF).</p>
            </div>
            <ul className="space-y-2">
              {mentions.map((m) => (
                <li key={m.code} className="rounded-[10px] border border-border p-3" data-card-mention={m.code} data-status={m.status}>
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    {m.status === "ok" ? <CircleCheck className="size-4 text-success" aria-hidden /> : m.status === "manque" ? <CircleAlert className="size-4 text-danger" aria-hidden /> : <CircleHelp className="size-4 text-warning" aria-hidden />}
                    <span className="min-w-0 flex-1">{m.label}</span>
                    <span className={`text-[11px] font-semibold ${m.status === "ok" ? "text-success" : m.status === "manque" ? "text-danger" : "text-warning"}`}>{m.status === "ok" ? "Présente" : m.status === "manque" ? "Manquante" : "À vérifier"}</span>
                  </p>
                  {m.status !== "ok" && <p className="mt-1 text-xs text-muted">{m.hint}</p>}
                  {m.examples && m.status !== "ok" && <p className="mt-1 truncate text-[11px] text-muted">Ex. : {m.examples.join(" · ")}</p>}
                  {m.add && m.status !== "ok" && p.canManage && (
                    <button type="button" className="mt-2 inline-flex w-full items-start gap-1.5 rounded-[10px] border border-accent/40 bg-accent-soft px-3 py-2 text-left text-xs font-semibold text-accent hover:border-accent" onClick={() => addMention(m.add!)} data-card-mention-add={m.code}><Plus className="mt-px size-3.5 shrink-0" aria-hidden /><span>Ajouter « {m.add} »</span></button>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-muted">Une mention ajoutée se place en bas de la dernière page : déplacez-la si besoin, puis enregistrez.</p>
          </div>
        )}
        {tab === "en-ligne" && p.canManage && (
          <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs" data-card-online={online ? "on" : "off"}>
            <p className="flex items-center gap-1.5 text-sm font-semibold"><QrCode className="size-4" aria-hidden />Carte en ligne et QR code</p>
            {!online ? (
              <>
                <p className="text-xs text-muted">Vos clients scannent le QR code posé sur la table et lisent la carte sur leur téléphone, toujours à jour (dernière version enregistrée). Gratuit, sans application à installer.</p>
                <button type="button" className={primary} onClick={() => goOnline(true)} disabled={busy} data-card-go-online><Globe className="size-4" aria-hidden />Mettre la carte en ligne</button>
              </>
            ) : (
              <>
                {qr && (
                  <svg viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`} className="mx-auto block size-40 rounded-md border border-border bg-white" role="img" aria-label="QR code de la carte en ligne" data-card-qr>
                    <path d={qr.d} fill="#000" />
                  </svg>
                )}
                <div className="flex items-center gap-2 rounded-[10px] border border-border bg-surface-2 px-3 py-2">
                  <span className="min-w-0 flex-1 truncate text-xs" data-card-public-url>{online}</span>
                  <button type="button" className="shrink-0 text-xs font-semibold text-accent" onClick={() => { void navigator.clipboard?.writeText(online); setMsg({ tone: "success", text: "Adresse copiée." }); }}>Copier</button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a className={small} href={online} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden />Voir</a>
                  <a className={small} href={`/ma-carte/${p.id}/qr`} data-card-qr-pdf><Printer className="size-4" aria-hidden />QR à imprimer</a>
                  <button type="button" className={`${small} text-danger`} onClick={() => goOnline(false)} disabled={busy}>Retirer</button>
                </div>
                <p className="text-[11px] text-muted">Le QR code ne remplace pas la carte imprimée : gardez-en au moins une à disposition (règle DGCCRF). Retirer puis remettre en ligne change le QR code.</p>
                <div className="border-t border-border pt-3" data-card-sold-out-list>
                  <p className="text-sm font-semibold">Épuisé aujourd&apos;hui</p>
                  {soldOut.length === 0
                    ? <p className="mt-1 text-xs text-muted">Aucun plat. Choisissez le nom d&apos;un plat sur la carte, puis « Épuisé aujourd&apos;hui » : il est barré sur la carte en ligne jusqu&apos;à ce soir minuit.</p>
                    : <ul className="mt-2 space-y-1.5">{soldOut.map((sid) => {
                        const it = every.find((x) => x.id === sid);
                        return (
                          <li key={sid} className="flex items-center gap-2 text-sm">
                            <span className="min-w-0 flex-1 truncate">{it ? current(it, edits, layout).text : sid}</span>
                            <button type="button" className="shrink-0 text-xs font-semibold text-accent" onClick={() => markSoldOut(sid, false)} disabled={busy}>Remettre</button>
                          </li>
                        );
                      })}</ul>}
                </div>
              </>
            )}
          </div>
        )}
        {tab === "prix" && p.canManage && (
          <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs" data-card-prices>
            <p className="flex items-center gap-1.5 text-sm font-semibold"><TrendingUp className="size-4" aria-hidden />Changer les prix</p>
            <div><Label htmlFor="carte-sur">Sur</Label>
              <Select id="carte-sur" value={scope} onChange={(e) => setScope(e.target.value)} data-card-price-scope>
                <option value="">Toute la carte ({priceCount})</option>
                {sections.map((sc) => <option key={sc.key} value={sc.key}>{sc.title} ({sc.count})</option>)}
              </Select></div>
            <div role="radiogroup" aria-label="Changer les prix" className="flex gap-1.5">
              {([["pct", "En %"], ["eur", "En €"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={unit === k} onClick={() => { setUnit(k); setPercent(k === "eur" ? "1" : "3"); }}
                  className={`h-9 flex-1 rounded-[10px] border text-xs font-semibold ${unit === k ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2"}`}>{l}</button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label htmlFor="carte-pct">{unit === "eur" ? "Hausse en € (−1 pour baisser)" : "Hausse en % (−3 pour baisser)"}</Label><Input id="carte-pct" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} /></div>
              <div><Label htmlFor="carte-arrondi">Arrondi</Label>
                <Select id="carte-arrondi" value={rounding} onChange={(e) => setRounding(e.target.value as Rounding)}>
                  {Object.entries(ROUNDINGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select></div>
            </div>
            <button type="button" className={small} onClick={bump} disabled={!priceCount}>Appliquer</button>
            {(p.priceHistory?.length ?? 0) > 0 && (
              <div className="border-t border-border pt-3" data-card-price-history>
                <p className="text-sm font-semibold">Derniers prix</p>
                <ul className="mt-2 max-h-56 space-y-1 overflow-auto text-xs">
                  {p.priceHistory!.flatMap((h) => h.changes.map((c, k) => (
                    <li key={`${h.at}-${k}`} className="flex gap-2">
                      <span className="shrink-0 text-muted">{new Date(h.at).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" })}</span>
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      <span className="shrink-0 whitespace-nowrap"><span className="text-muted line-through">{c.from}</span> {c.to}</span>
                    </li>
                  ))).slice(0, 30)}
                </ul>
              </div>
            )}
          </div>
        )}
        {tab === "historique" && (
          <div className="rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs">
            <p className="mb-2 text-sm font-semibold">Textes modifiés ({changed.length + layout.added.length})</p>
            {layout.added.length > 0 && (
              <ul className="mb-2 space-y-1 text-xs" data-card-added>{layout.added.map((a) => <li key={a.id} className="text-success"><span className="font-semibold">Ajouté :</span> {a.text}</li>)}</ul>
            )}
            {changed.length === 0 ? (layout.added.length ? null : <p className="text-xs text-muted">La carte est telle que déposée.</p>) : (
              <ul className="max-h-80 space-y-2 overflow-auto text-xs">
                {changed.map((it) => (
                  <li key={it.id} className="flex items-start gap-2">
                    <span className="min-w-0 flex-1"><span className="block text-muted line-through">{it.text}</span><span className={`block font-medium ${itemText(it, edits) ? "" : "text-danger"}`}>{itemText(it, edits) || "(retiré)"}</span></span>
                    {p.canManage && itemText(it, edits) !== "" && <button type="button" className="shrink-0 rounded p-1 text-muted hover:bg-surface-2 hover:text-fg" onClick={() => reset(it.id)} title="Remettre le texte d'origine" aria-label={`Remettre « ${it.text} »`}><RotateCcw className="size-3.5" /></button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

/** Pastilles des couleurs de Ma charte (v0.405) : un clic pose la couleur. */
function BrandDots({ colors, current, pick }: { colors?: string[]; current: string; pick: (c: string) => void }) {
  if (!colors?.length) return null;
  return (
    <span className="inline-flex items-center gap-1" role="group" aria-label="Couleurs de ma charte" data-card-brand-colors>
      {colors.map((c) => (
        <button key={c} type="button" title={c} aria-label={`Couleur ${c}`} aria-pressed={current.toLowerCase() === c} onClick={() => pick(c)}
          className={`size-7 rounded-full border ${current.toLowerCase() === c ? "ring-2 ring-accent ring-offset-1" : "border-border"}`} style={{ background: c }} />
      ))}
    </span>
  );
}
