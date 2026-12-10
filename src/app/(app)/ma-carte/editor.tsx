"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FileDown, MessageSquare, Redo2, RotateCcw, Save, TrendingUp, Undo2 } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import {
  ROUNDINGS, SEASONS, bumpAllPrices, parseEuroChange, cleanEdits, cssFont, cssFontName, isEdited, isPrice, itemText,
  type CardEdits, type CardItem, type Rounding,
} from "@/lib/carte/rules";
import { applyCardChat, CHAT_EXAMPLES, type ChatChoice } from "@/lib/carte/chat";
import { allItems, cleanLayout, current, drawOps, isAddedId, type CardLayout } from "@/lib/carte/layout";
import { saveMenuCardAction } from "./actions";

type Page = { n: number; w: number; h: number; rotate: number };
export type CardEditorProps = {
  id: string; title: string; season: string; edits: CardEdits; layout: CardLayout; items: CardItem[]; pages: Page[]; canManage: boolean;
  /** Polices d'origine de la carte à essayer pour chaque police du PDF (v0.310). */
  fontStacks?: Record<string, string[]>;
};
type ChatLine = { who: "moi" | "altair"; text: string; choices?: ChatChoice[]; undo?: boolean };

const small = "inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary = "inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10";
const pct = (v: number, of: number) => `${(v / of) * 100}%`;
/** Taille en unité de conteneur : la page s'affiche à la largeur disponible, les textes suivent. */
const cq = (pt: number, pageW: number) => `${(pt / pageW) * 100}cqw`;


export function CardEditor(p: CardEditorProps) {
  const [edits, setEdits] = useState<CardEdits>(p.edits);
  const [layout, setLayout] = useState<CardLayout>(p.layout);
  const [history, setHistory] = useState<{ edits: CardEdits; layout: CardLayout }[]>([]);
  // v0.310 : modifications annulées, que « Rétablir » remet ; vidée dès qu'une nouvelle modification est faite.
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
  const snap = (e: CardEdits, l: CardLayout) => JSON.stringify({ e: cleanEdits(p.items, e), l: cleanLayout(p.items, l) });
  const saved = useRef(JSON.stringify({ c: snap(p.edits, p.layout), t: p.title, s: p.season }));
  const dirty = JSON.stringify({ c: snap(edits, layout), t: title, s: season }) !== saved.current;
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
  const keys = useRef({ undo, redo });
  keys.current = { undo, redo };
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
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.canManage]);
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
    if (r.status === "success") { saved.current = JSON.stringify({ c: snap(clean, lay), t: title, s: season }); setEdits(clean); setLayout(lay); }
    setMsg({ tone: r.status === "success" ? "success" : "danger", text: r.message ?? "" });
  });
  const bump = () => {
    let r: ReturnType<typeof bumpAllPrices>;
    if (unit === "eur") {
      const cents = parseEuroChange(percent);
      if (cents === null) { setMsg({ tone: "danger", text: "Indiquez un montant en euros entre -100 et +100, par exemple 1, 2 ou -0,50." }); return; }
      r = bumpAllPrices(p.items, edits, { euroCents: cents }, rounding);
    } else {
      const m = /^([+-]?)(\d{1,2})(?:[.,](\d))?$/.exec(percent.replace(/−/g, "-").replace(/\s|%/g, ""));
      const tenths = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 10 + Number(m[3] ?? 0)) : 0;
      if (!m || tenths === 0 || Math.abs(tenths) > 500) { setMsg({ tone: "danger", text: "Indiquez un pourcentage entre -50 et +50, par exemple 3 ou 2,5." }); return; }
      r = bumpAllPrices(p.items, edits, tenths, rounding);
    }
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
      saved.current = JSON.stringify({ c: snap(clean, lay), t: title, s: season });
    }
    window.location.href = `/ma-carte/${p.id}/pdf`;
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4" data-card-pages>
        {faces && <style>{faces}</style>}
        {p.canManage && (
          <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 bg-canvas/95 py-1 backdrop-blur" data-card-history>
            <button type="button" className={small} onClick={undo} disabled={!history.length} title="Annuler (Ctrl+Z)" data-card-undo-bar><Undo2 className="size-4" aria-hidden />Annuler</button>
            <button type="button" className={small} onClick={redo} disabled={!future.length} title="Rétablir (Ctrl+Y)" data-card-redo><Redo2 className="size-4" aria-hidden />Rétablir</button>
            <p className="text-sm text-muted">Cliquez sur un texte de la carte pour le changer. Entrée pour valider, Échap pour annuler.</p>
          </div>
        )}
        {p.pages.map((pg) => (
          <div key={pg.n} className="relative w-full overflow-hidden rounded-md border border-border bg-white shadow-sm" style={{ containerType: "inline-size", aspectRatio: `${pg.w} / ${pg.h}` }} data-card-page={pg.n}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/ma-carte/${p.id}/page/${pg.n}`} alt={`Page ${pg.n} de la carte d'origine`} className="absolute inset-0 h-full w-full select-none" draggable={false} />
            {ops.masks.filter((m) => m.page === pg.n).map((m, k) => (
              <span key={`m${k}`} aria-hidden className="absolute" style={{ left: pct(m.x, pg.w), top: pct(m.y, pg.h), width: pct(m.w, pg.w), height: pct(m.h, pg.h), background: m.color }} />
            ))}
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
              const x = op?.x ?? it.x, y = op?.y ?? cur.y, size = op?.size ?? it.size, w = Math.max(op?.width ?? it.w, size);
              const box = { x: x - size * 0.12, y: y - size * 0.92, w: w + size * 0.24, h: size * 1.18 };
              if (active === it.id) {
                const iw = Math.max(box.w, it.size * 8);
                const left = Math.max(0, it.align === "right" ? box.x + box.w - iw : it.align === "center" ? box.x + box.w / 2 - iw / 2 : box.x);
                return (
                  <input key={it.id} autoFocus value={draft} maxLength={300} aria-label="Texte de la carte"
                    onChange={(e) => setDraft(e.target.value)} onBlur={commit}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape") { e.preventDefault(); setActive(null); } }}
                    className="absolute z-10 rounded-sm border-0 px-0 outline outline-2 outline-accent"
                    style={{ left: pct(left, pg.w), top: pct(box.y, pg.h), width: pct(Math.min(iw, pg.w - left), pg.w), height: pct(box.h, pg.h), background: it.bg, color: it.color,
                      ...cssFont(it.font, p.fontStacks), fontSize: cq(it.size, pg.w), lineHeight: 1, textAlign: it.align ?? "left" }} />
                );
              }
              return (
                <button key={it.id} type="button" onClick={() => open(it)} disabled={!p.canManage} title={p.canManage ? "Modifier ce texte" : undefined} data-card-item={cur.text}
                  className={`absolute block rounded-[2px] bg-transparent p-0 ${p.canManage ? "cursor-text hover:outline hover:outline-2 hover:outline-accent/60" : "cursor-default"}`}
                  style={{ left: pct(box.x, pg.w), top: pct(box.y, pg.h), width: pct(box.w, pg.w), height: pct(box.h, pg.h) }} />
              );
            })}
            {pg.rotate % 360 !== 0 && <p className="absolute inset-x-0 bottom-0 bg-white/90 p-2 text-xs text-muted">Page tournée : ses textes ne sont pas modifiables.</p>}
          </div>
        ))}
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        {p.canManage && (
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

        {p.canManage && (
          <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-xs" data-card-prices>
            <p className="flex items-center gap-1.5 text-sm font-semibold"><TrendingUp className="size-4" aria-hidden />Changer tous les prix</p>
            <p className="text-xs text-muted">{priceCount} prix reconnu{priceCount > 1 ? "s" : ""} sur la carte. Le nouveau prix est arrondi au-dessus.</p>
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
            <button type="button" className={small} onClick={bump} disabled={!priceCount}>Appliquer aux prix</button>
          </div>
        )}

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
      </aside>
    </div>
  );
}
