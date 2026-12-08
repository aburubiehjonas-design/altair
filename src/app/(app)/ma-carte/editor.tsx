"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FileDown, RotateCcw, Save, TrendingUp } from "lucide-react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { printable, textWidth } from "@/lib/affichage/rules";
import {
  ROUNDINGS, SEASONS, bumpAllPrices, parseEuroChange, cleanEdits, cssFont, fittedSize, isEdited, isPrice, itemText, placement, standardFace,
  type CardEdits, type CardItem, type Rounding,
} from "@/lib/carte/rules";
import { saveMenuCardAction } from "./actions";

type Page = { n: number; w: number; h: number; rotate: number };
export type CardEditorProps = {
  id: string; title: string; season: string; edits: CardEdits; items: CardItem[]; pages: Page[]; canManage: boolean;
};

const small = "inline-flex h-11 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9";
const primary = "inline-flex h-11 items-center justify-center gap-1.5 rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10";
const pct = (v: number, of: number) => `${(v / of) * 100}%`;
/** Taille en unité de conteneur : la page s'affiche à la largeur disponible, les textes suivent. */
const cq = (pt: number, pageW: number) => `${(pt / pageW) * 100}cqw`;

function newWidth(it: CardItem, text: string) {
  const t = printable(text);
  return t ? textWidth(t, fittedSize(it, t), standardFace(it.font)) : 0;
}

export function CardEditor(p: CardEditorProps) {
  const [edits, setEdits] = useState<CardEdits>(p.edits);
  const [title, setTitle] = useState(p.title);
  const [season, setSeason] = useState(p.season);
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [percent, setPercent] = useState("3");
  const [unit, setUnit] = useState<"pct" | "eur">("pct");
  const [rounding, setRounding] = useState<Rounding>("0.1");
  const [msg, setMsg] = useState<{ tone: "success" | "danger" | "info"; text: string } | null>(null);
  const [saving, start] = useTransition();
  const saved = useRef(JSON.stringify({ e: cleanEdits(p.items, p.edits), t: p.title, s: p.season }));
  const dirty = JSON.stringify({ e: cleanEdits(p.items, edits), t: title, s: season }) !== saved.current;
  const byPage = useMemo(() => {
    const m = new Map<number, CardItem[]>();
    for (const it of p.items) m.set(it.page, [...(m.get(it.page) ?? []), it]);
    return m;
  }, [p.items]);
  const changed = p.items.filter((it) => isEdited(it, edits));
  const priceCount = p.items.filter((it) => isPrice(itemText(it, edits))).length;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const open = (it: CardItem) => { if (!p.canManage) return; setActive(it.id); setDraft(itemText(it, edits)); };
  const commit = () => {
    if (!active) return;
    const it = p.items.find((i) => i.id === active)!;
    const v = draft.replace(/\s+/g, " ").trim();
    setEdits((e) => { const n = { ...e }; if (v === it.text) delete n[it.id]; else n[it.id] = v; return n; });
    setActive(null);
  };
  const reset = (id: string) => setEdits((e) => { const n = { ...e }; delete n[id]; return n; });

  const save = () => start(async () => {
    const clean = cleanEdits(p.items, edits);
    const r = await saveMenuCardAction(p.id, { edits: clean, title, season });
    if (r.status === "success") { saved.current = JSON.stringify({ e: clean, t: title, s: season }); setEdits(clean); }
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
    setEdits(r.edits);
    setMsg({ tone: "info", text: `${r.changed} prix modifié${r.changed > 1 ? "s" : ""}. Vérifiez puis enregistrez.` });
  };
  const download = () => start(async () => {
    if (dirty && p.canManage) {
      const clean = cleanEdits(p.items, edits);
      const r = await saveMenuCardAction(p.id, { edits: clean, title, season });
      if (r.status !== "success") { setMsg({ tone: "danger", text: r.message ?? "" }); return; }
      saved.current = JSON.stringify({ e: clean, t: title, s: season });
    }
    window.location.href = `/ma-carte/${p.id}/pdf`;
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-4" data-card-pages>
        {p.canManage && <p className="text-sm text-muted">Cliquez sur un texte de la carte pour le changer. Entrée pour valider, Échap pour annuler.</p>}
        {p.pages.map((pg) => (
          <div key={pg.n} className="relative w-full overflow-hidden rounded-md border border-border bg-white shadow-sm" style={{ containerType: "inline-size", aspectRatio: `${pg.w} / ${pg.h}` }} data-card-page={pg.n}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/ma-carte/${p.id}/page/${pg.n}`} alt={`Page ${pg.n} de la carte d'origine`} className="absolute inset-0 h-full w-full select-none" draggable={false} />
            {(byPage.get(pg.n) ?? []).map((it) => {
              const text = itemText(it, edits);
              const edited = isEdited(it, edits);
              const nw = edited ? newWidth(it, text) : it.w;
              const { drawX, box } = placement(it, nw);
              const size = edited ? fittedSize(it, printable(text)) : it.size;
              if (active === it.id) {
                const w = Math.max(box.w, it.size * 8);
                const left = Math.max(0, it.align === "right" ? box.x + box.w - w : it.align === "center" ? box.x + box.w / 2 - w / 2 : box.x);
                return (
                  <input key={it.id} autoFocus value={draft} maxLength={300} aria-label="Texte de la carte"
                    onChange={(e) => setDraft(e.target.value)} onBlur={commit}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape") { e.preventDefault(); setActive(null); } }}
                    className="absolute z-10 rounded-sm border-0 px-0 outline outline-2 outline-accent"
                    style={{ left: pct(left, pg.w), top: pct(box.y, pg.h), width: pct(Math.min(w, pg.w - left), pg.w), height: pct(box.h, pg.h), background: it.bg, color: it.color,
                      ...cssFont(it.font), fontSize: cq(it.size, pg.w), lineHeight: 1, textAlign: it.align ?? "left" }} />
                );
              }
              return (
                <button key={it.id} type="button" onClick={() => open(it)} disabled={!p.canManage} title={p.canManage ? "Modifier ce texte" : undefined} data-card-item={it.text}
                  className={`absolute block rounded-[2px] p-0 text-left ${p.canManage ? "cursor-text hover:outline hover:outline-2 hover:outline-accent/60" : "cursor-default"} ${edited ? "outline-dashed outline-1 outline-accent/40" : ""}`}
                  style={{ left: pct(box.x, pg.w), top: pct(box.y, pg.h), width: pct(box.w, pg.w), height: pct(box.h, pg.h), background: edited ? it.bg : "transparent" }}>
                  {edited && (
                    <span className="absolute whitespace-nowrap" style={{ left: cq(drawX - box.x, pg.w), top: cq(it.size * 0.92 - size * 0.86, pg.w), color: it.color, ...cssFont(it.font), fontSize: cq(size, pg.w), lineHeight: 1 }}>
                      {text}
                    </span>
                  )}
                </button>
              );
            })}
            {pg.rotate % 360 !== 0 && <p className="absolute inset-x-0 bottom-0 bg-white/90 p-2 text-xs text-muted">Page tournée : ses textes ne sont pas modifiables.</p>}
          </div>
        ))}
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
          <p className="mb-2 text-sm font-semibold">Textes modifiés ({changed.length})</p>
          {changed.length === 0 ? <p className="text-xs text-muted">La carte est telle que déposée.</p> : (
            <ul className="max-h-80 space-y-2 overflow-auto text-xs">
              {changed.map((it) => (
                <li key={it.id} className="flex items-start gap-2">
                  <span className="min-w-0 flex-1"><span className="block text-muted line-through">{it.text}</span><span className="block font-medium">{itemText(it, edits) || "(effacé)"}</span></span>
                  {p.canManage && <button type="button" className="shrink-0 rounded p-1 text-muted hover:bg-surface-2 hover:text-fg" onClick={() => reset(it.id)} title="Remettre le texte d'origine" aria-label={`Remettre « ${it.text} »`}><RotateCcw className="size-3.5" /></button>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
