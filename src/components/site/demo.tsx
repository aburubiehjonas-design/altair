"use client";
import { useMemo, useState } from "react";
import {
  CalendarRange,
  Check,
  Minus,
  PackageSearch,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Thermometer,
  Timer,
  Truck,
} from "lucide-react";
import { CORRECTIVE_ACTIONS } from "@/lib/haccp/corrective-text";
import { formatEuros } from "@/lib/site/format";
import { pluriel } from "@/lib/format/pluriel";

/**
 * Démonstration publique (v0.310) : un bac à sable qui reprend les gestes des vrais écrans d'ALTAIR avec des données
 * FICTIVES. Tout reste dans la page : aucun compte, aucune requête, aucune écriture en base. Ce n'est pas le mode
 * « Démonstration » de l'application (retiré en v0.199 et non réintroduit).
 */
type Tab = "haccp" | "planning" | "achats" | "pointeuse";
const TABS: { id: Tab; label: string; icon: typeof ShieldCheck; color: string; soft: string }[] = [
  { id: "haccp", label: "HACCP", icon: ShieldCheck, color: "var(--mod-haccp)", soft: "var(--mod-haccp-soft)" },
  { id: "planning", label: "Planning", icon: CalendarRange, color: "var(--mod-rh)", soft: "var(--mod-rh-soft)" },
  { id: "achats", label: "Commander", icon: PackageSearch, color: "var(--mod-achats)", soft: "var(--mod-achats-soft)" },
  { id: "pointeuse", label: "Pointeuse", icon: Timer, color: "var(--mod-rh)", soft: "var(--mod-rh-soft)" },
];

export function DemoSandbox() {
  const [tab, setTab] = useState<Tab>("haccp");
  const [run, setRun] = useState(0);
  return (
    <div className="st-browser mx-auto max-w-[1080px]">
      <div className="st-browser-bar" aria-hidden>
        <i />
        <i />
        <i />
        <span>altair.paris · démonstration</span>
      </div>
      <div className="bg-canvas">
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-bg px-3 py-3 sm:px-5">
          {/* Téléphone : les quatre gestes tiennent sur une ligne (deux étaient hors de l'écran). */}
          <div
            role="tablist"
            aria-label="Modules de la démonstration"
            className="grid w-full grid-cols-4 gap-1 sm:flex sm:w-auto sm:flex-1"
          >
            {TABS.map((t, k) => (
              <button
                key={t.id}
                id={`demo-tab-${t.id}`}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                aria-controls="demo-panel"
                tabIndex={tab === t.id ? 0 : -1}
                onKeyDown={(e) => {
                  const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? TABS.length - 1 : 0;
                  if (!step) return;
                  e.preventDefault();
                  const next = TABS[(k + step) % TABS.length]!;
                  setTab(next.id);
                  document.getElementById(`demo-tab-${next.id}`)?.focus();
                }}
                onClick={() => setTab(t.id)}
                className={`inline-flex min-w-0 flex-col items-center gap-1 rounded-2xl px-1 py-2 text-xs font-semibold transition-colors sm:h-10 sm:shrink-0 sm:flex-row sm:gap-2 sm:rounded-full sm:px-3.5 sm:py-0 sm:text-sm ${tab === t.id ? "bg-surface shadow-xs" : "text-muted hover:text-fg"}`}
              >
                <span
                  className="grid h-6 w-6 place-items-center rounded-full"
                  style={{ background: t.soft, color: t.color }}
                >
                  <t.icon className="h-3.5 w-3.5" aria-hidden />
                </span>
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setRun(run + 1)}
            className="hidden h-9 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-semibold text-muted hover:bg-surface-2 hover:text-fg sm:inline-flex"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            Recommencer
          </button>
        </div>
        <p className="flex items-center justify-center gap-2 bg-demo/10 px-4 py-1.5 text-center text-xs font-medium text-demo">
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
          Données fictives. Rien n&apos;est enregistré ni envoyé.
        </p>
        <div
          id="demo-panel"
          role="tabpanel"
          aria-labelledby={`demo-tab-${tab}`}
          key={`${tab}-${run}`}
          className="st-tab-in min-h-[520px] p-4 sm:p-7"
        >
          {tab === "haccp" && <HaccpDemo />}
          {tab === "planning" && <PlanningDemo />}
          {tab === "achats" && <OrderDemo />}
          {tab === "pointeuse" && <ClockDemo />}
        </div>
        <button
          type="button"
          onClick={() => setRun(run + 1)}
          className="flex h-12 w-full items-center justify-center gap-2 border-t border-border text-sm font-semibold text-muted sm:hidden"
        >
          <RotateCcw className="h-4 w-4" aria-hidden />
          Recommencer
        </button>
      </div>
    </div>
  );
}

/* ── HACCP : relevés de température (dixièmes de degré, entiers) et plan de nettoyage ─────────────────────────────── */
const EQUIP = [
  { id: "frigo", name: "Frigo cuisine", min: 0, max: 40, start: 35 },
  { id: "cf", name: "Chambre froide positive", min: 0, max: 40, start: 62 },
  { id: "congel", name: "Congélateur", min: -300, max: -180, start: -195 },
  { id: "vitrine", name: "Vitrine desserts", min: 0, max: 40, start: 30 },
];
const CLEAN = [
  "Plans de travail et planches",
  "Piano, plaques et fours",
  "Sols de la cuisine",
  "Poignées et interrupteurs",
];
const deg = (t: number) => `${t < 0 ? "−" : ""}${Math.trunc(Math.abs(t) / 10)},${Math.abs(t) % 10} °C`;

/** Trois des actions proposées par l'application pour un relevé hors plage (mêmes mots). */
const ACTIONS = CORRECTIVE_ACTIONS.filter((a) => /^(?:Porte|Produits transférés|Technicien)/.test(a));

function HaccpDemo() {
  const [temps, setTemps] = useState<Record<string, number>>(() =>
    Object.fromEntries(EQUIP.map((e) => [e.id, e.start])),
  );
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  // Relevé hors plage : l'application demande ce qui a été fait avant d'enregistrer, la démonstration aussi.
  const [asked, setAsked] = useState<Record<string, boolean>>({});
  const [actions, setActions] = useState<Record<string, string>>({});
  const [clean, setClean] = useState<boolean[]>(CLEAN.map(() => false));
  const done = Object.values(saved).filter(Boolean).length + clean.filter(Boolean).length;
  const total = EQUIP.length + CLEAN.length;
  const pct = Math.round((done * 100) / total);
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1fr]">
      <div className="lg:col-span-2 flex flex-wrap items-center gap-5 rounded-card border border-border bg-surface p-5 shadow-xs">
        <Ring pct={pct} />
        {/* Texte agrandi : le compte passe sous l'anneau au lieu d'être coupé. */}
        <div className="min-w-0" style={{ flex: "1 1 10rem" }}>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">HACCP du jour · Brasserie Démo</p>
          <p className="mt-1 font-display text-xl font-bold tracking-[-0.02em]">
            {done === total
              ? "Tout est fait pour aujourd'hui."
              : `Il reste ${pluriel(total - done, "tâche")} à faire aujourd'hui.`}
          </p>
          <p className="text-sm text-muted">
            {pluriel(done, "faite")} sur {total}
          </p>
        </div>
      </div>
      <section
        aria-label="Relevés de température"
        className="rounded-card border border-border bg-surface p-5 shadow-xs"
      >
        <h3 className="flex items-center gap-2 font-display text-lg font-bold">
          <Thermometer className="h-5 w-5 text-danger" aria-hidden />
          Relevés de température
        </h3>
        <ul className="mt-4 space-y-3">
          {EQUIP.map((e) => {
            const t = temps[e.id] ?? e.start;
            const ok = t >= e.min && t <= e.max;
            const isSaved = saved[e.id];
            return (
              <li
                key={e.id}
                className={`rounded-2xl border p-3.5 transition-colors ${isSaved ? (ok ? "border-success/40 bg-success/8" : "border-danger/40 bg-danger/8") : "border-border"}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">{e.name}</p>
                    <p className="text-xs text-muted">
                      Plage {deg(e.min)} à {deg(e.max)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isSaved}
                      aria-label={`Baisser la température : ${e.name}`}
                      onClick={() => setTemps({ ...temps, [e.id]: t - 5 })}
                      className="grid h-11 w-11 place-items-center rounded-full border border-border-strong disabled:opacity-40"
                    >
                      <Minus className="h-4 w-4" aria-hidden />
                    </button>
                    <output
                      style={{ width: "min(84px, 21vw)" }}
                      className="num text-center font-display text-lg font-bold"
                    >
                      {deg(t)}
                    </output>
                    <button
                      type="button"
                      disabled={isSaved}
                      aria-label={`Monter la température : ${e.name}`}
                      onClick={() => setTemps({ ...temps, [e.id]: t + 5 })}
                      className="grid h-11 w-11 place-items-center rounded-full border border-border-strong disabled:opacity-40"
                    >
                      <Plus className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className={`text-xs font-semibold ${ok ? "text-success" : "text-danger"}`}>
                    {ok ? "Dans la plage" : isSaved ? `Hors plage · ${actions[e.id]}` : "Hors plage"}
                  </p>
                  {isSaved ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-success">
                      <Check className="h-3.5 w-3.5" aria-hidden />
                      Enregistré, horodaté
                    </span>
                  ) : !ok && asked[e.id] ? null : (
                    <button
                      type="button"
                      onClick={() => (ok ? setSaved({ ...saved, [e.id]: true }) : setAsked({ ...asked, [e.id]: true }))}
                      className="h-9 rounded-full bg-accent px-4 text-xs font-semibold text-white"
                    >
                      Enregistrer
                    </button>
                  )}
                </div>
                {!ok && !isSaved && asked[e.id] && (
                  <fieldset className="mt-3" data-demo-action>
                    <legend className="text-sm font-semibold">Qu&apos;avez-vous fait ?</legend>
                    <div className="mt-2 grid gap-2">
                      {ACTIONS.map((a) => (
                        <button
                          key={a}
                          type="button"
                          onClick={() => {
                            setActions({ ...actions, [e.id]: a });
                            setSaved({ ...saved, [e.id]: true });
                          }}
                          className="rounded-2xl border border-border-strong px-4 py-2 text-left text-sm font-semibold"
                        >
                          {a}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-label="Plan de nettoyage" className="rounded-card border border-border bg-surface p-5 shadow-xs">
        <h3 className="flex items-center gap-2 font-display text-lg font-bold">
          <Sparkles className="h-5 w-5 text-success" aria-hidden />
          Plan de nettoyage
        </h3>
        <ul className="mt-4 space-y-2.5">
          {CLEAN.map((c, i) => (
            <li key={c}>
              <button
                type="button"
                role="checkbox"
                aria-checked={clean[i]}
                onClick={() => setClean(clean.map((v, j) => (j === i ? !v : v)))}
                className={`flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left transition-colors ${clean[i] ? "border-success/40 bg-success/8" : "border-border hover:bg-surface-2"}`}
              >
                <span
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg border ${clean[i] ? "border-success bg-success text-white" : "border-border-strong"}`}
                >
                  {clean[i] && <Check className="h-4 w-4" aria-hidden />}
                </span>
                <span className="text-sm font-medium">{c}</span>
                {clean[i] && <span className="ml-auto text-xs text-success">Fait</span>}
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted">
          Dans ALTAIR, chaque enregistrement garde l&apos;heure et le nom de la personne, et ne peut plus être modifié.
        </p>
      </section>
    </div>
  );
}

function Ring({ pct }: { pct: number }) {
  const len = 2 * Math.PI * 34;
  return (
    <svg viewBox="0 0 80 80" className="h-20 w-20 shrink-0" role="img" aria-label={`${pct} % des tâches faites`}>
      <circle cx="40" cy="40" r="34" fill="none" stroke="var(--surface-3)" strokeWidth="7" />
      <circle
        cx="40"
        cy="40"
        r="34"
        fill="none"
        stroke={pct === 100 ? "var(--success)" : "var(--warning)"}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={len}
        strokeDashoffset={len - (len * pct) / 100}
        transform="rotate(-90 40 40)"
        style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.22,1,0.36,1), stroke 300ms" }}
      />
      <text
        x="40"
        y="46"
        textAnchor="middle"
        className="num"
        style={{ font: "700 18px var(--font-display)", fill: "var(--text)" }}
      >
        {pct}%
      </text>
    </svg>
  );
}

/* ── Planning : un clic pose un shift, les heures se recalculent (minutes entières) ───────────────────────────────── */
const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const STAFF = [
  { name: "Camille Exemple", team: "Cuisine", contract: 39 },
  { name: "Alex Démo", team: "Salle", contract: 35 },
  { name: "Lou Essai", team: "Salle", contract: 24 },
];
const SHIFTS = [
  null,
  { label: "Matin", hours: "9h30 – 14h30", minutes: 300 },
  { label: "Soir", hours: "18h30 – 23h00", minutes: 270 },
  { label: "Repos", hours: "", minutes: 0 },
] as const;
const hm = (m: number) => `${Math.trunc(m / 60)}h${String(m % 60).padStart(2, "0")}`;

function PlanningDemo() {
  const [grid, setGrid] = useState<number[][]>([
    [3, 1, 1, 2, 1, 2, 3],
    [3, 2, 2, 0, 2, 2, 3],
    [0, 0, 1, 1, 0, 2, 3],
  ]);
  const [published, setPublished] = useState(false);
  const cycle = (r: number, d: number) => {
    setPublished(false);
    setGrid(grid.map((row, i) => (i === r ? row.map((v, j) => (j === d ? (v + 1) % SHIFTS.length : v)) : row)));
  };
  const totals = useMemo(() => grid.map((row) => row.reduce((s, v) => s + (SHIFTS[v]?.minutes ?? 0), 0)), [grid]);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${published ? "bg-success/12 text-success" : "bg-surface-3 text-muted"}`}
          >
            {published ? "Publié" : "Brouillon"}
          </span>
          <p className="text-sm text-muted">Touchez une case pour changer le shift.</p>
        </div>
        <button
          type="button"
          onClick={() => setPublished(true)}
          className="h-10 rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent"
        >
          Publier la semaine
        </button>
      </div>
      <div className="mt-4 overflow-x-auto rounded-card border border-border bg-surface shadow-xs">
        <table className="w-full min-w-[720px] border-collapse text-left text-sm">
          <thead>
            <tr className="bg-surface-2">
              <th scope="col" className="p-3 font-semibold">
                Semaine type
              </th>
              {DAYS.map((d) => (
                <th key={d} scope="col" className="p-3 text-center font-semibold">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {STAFF.map((s, r) => {
              const worked = totals[r] ?? 0;
              const diff = worked - s.contract * 60;
              return (
                <tr key={s.name} className="border-t border-border align-top">
                  <th scope="row" className="w-[190px] p-3 font-normal">
                    <p className="font-semibold text-accent">{s.name}</p>
                    <p className="num text-xs text-muted">
                      {s.team} · {hm(worked)} / {s.contract}h
                    </p>
                    {diff !== 0 && (
                      <span
                        className={`num mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${diff > 0 ? "bg-warning/12 text-warning" : "bg-danger/12 text-danger"}`}
                      >
                        {diff > 0 ? "+" : "−"}
                        {hm(Math.abs(diff))}
                      </span>
                    )}
                  </th>
                  {(grid[r] ?? []).map((v, d) => {
                    const sh = SHIFTS[v];
                    return (
                      <td key={d} className="p-1.5">
                        <button
                          type="button"
                          onClick={() => cycle(r, d)}
                          aria-label={`${s.name}, ${DAYS[d]} : ${sh ? sh.label : "vide"}. Changer`}
                          className={`h-[58px] w-full rounded-xl border px-2 text-left text-xs transition-all hover:-translate-y-0.5 ${!sh ? "border-dashed border-border text-muted" : sh.label === "Repos" ? "border-transparent bg-muted text-white" : r === 0 ? "border-rust-light bg-[var(--mod-achats-soft)]" : "border-sky-3 bg-sky-soft"}`}
                        >
                          {sh ? (
                            <>
                              <span className="block font-semibold">{sh.label}</span>
                              <span className="num block opacity-80">{sh.hours}</span>
                            </>
                          ) : (
                            <span className="block text-center text-lg leading-none">+</span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-xs text-muted">
        Dans ALTAIR, vous glissez aussi les shifts d&apos;un jour à l&apos;autre, et chaque salarié signe son planning
        depuis son téléphone.
      </p>
    </div>
  );
}

/* ── Commander : catalogue, panier, franco (centimes entiers) ─────────────────────────────────────────────────────── */
const PRODUCTS = [
  { id: "farine", name: "Farine T55", pack: "Sac de 5 kg", cents: 460 },
  { id: "beurre", name: "Beurre doux", pack: "Plaque de 1 kg", cents: 890 },
  { id: "creme", name: "Crème 35 %", pack: "Brique de 1 L", cents: 415 },
  { id: "oeufs", name: "Œufs plein air", pack: "Plateau de 30", cents: 720 },
  { id: "tomates", name: "Tomates grappe", pack: "Colis de 6 kg", cents: 1380 },
  { id: "saumon", name: "Filet de saumon", pack: "Pièce de 1,5 kg", cents: 3150 },
];
const FRANCO = 15000;

function OrderDemo() {
  const [qty, setQty] = useState<Record<string, number>>({ farine: 2 });
  const [sent, setSent] = useState(false);
  const total = PRODUCTS.reduce((s, p) => s + p.cents * (qty[p.id] ?? 0), 0);
  const count = Object.values(qty).reduce((s, n) => s + n, 0);
  const bump = (id: string, d: number) => {
    setSent(false);
    setQty({ ...qty, [id]: Math.max(0, Math.min(99, (qty[id] ?? 0) + d)) });
  };
  const pct = Math.min(100, Math.trunc((total * 100) / FRANCO));
  return (
    <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr] lg:items-start">
      <section aria-label="Catalogue" className="rounded-card border border-border bg-surface p-5 shadow-xs">
        <h3 className="font-display text-lg font-bold">
          Grossiste fictif <span className="ml-1 text-sm font-normal text-muted">livre mardi, jeudi et samedi</span>
        </h3>
        <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
          {PRODUCTS.map((p) => {
            const n = qty[p.id] ?? 0;
            return (
              <li
                key={p.id}
                className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 transition-colors ${n ? "border-accent/40 bg-accent-soft/50" : "border-border"}`}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{p.name}</p>
                  <p className="num text-xs text-muted">
                    {p.pack} · {formatEuros(p.cents)}
                  </p>
                </div>
                {n === 0 ? (
                  <button
                    type="button"
                    onClick={() => bump(p.id, 1)}
                    className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-border-strong px-3 text-xs font-semibold hover:bg-surface-2"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Ajouter
                  </button>
                ) : (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label={`Retirer un : ${p.name}`}
                      onClick={() => bump(p.id, -1)}
                      className="grid h-9 w-9 place-items-center rounded-full border border-border-strong bg-surface"
                    >
                      <Minus className="h-3.5 w-3.5" aria-hidden />
                    </button>
                    <output className="num w-7 text-center text-sm font-bold">{n}</output>
                    <button
                      type="button"
                      aria-label={`Ajouter un : ${p.name}`}
                      onClick={() => bump(p.id, 1)}
                      className="grid h-9 w-9 place-items-center rounded-full bg-accent text-white"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <section
        aria-label="Votre panier"
        className="rounded-card border border-border bg-surface p-5 shadow-xs"
        aria-live="polite"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold">Votre panier</h3>
          <span className="num rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold">{count}</span>
        </div>
        <div className="mt-4 flex items-baseline justify-between">
          <p className="text-sm text-muted">Total HT</p>
          <p className="num font-display text-3xl font-extrabold tracking-[-0.03em]">
            {formatEuros(total, { decimals: true })}
          </p>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-surface-3">
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${pct}%`, background: pct === 100 ? "var(--success)" : "var(--mod-achats)" }}
          />
        </div>
        <p className="mt-2 text-xs text-muted">
          {total >= FRANCO
            ? "Franco de port atteint : livraison sans frais."
            : `Encore ${formatEuros(FRANCO - total, { decimals: true })} pour atteindre le franco de ${formatEuros(FRANCO)}.`}
        </p>
        <button
          type="button"
          disabled={count === 0 || sent}
          onClick={() => setSent(true)}
          className="mt-5 h-11 w-full rounded-full bg-accent text-sm font-semibold text-white shadow-accent disabled:opacity-45 disabled:shadow-none"
        >
          Valider la commande
        </button>
        {sent && (
          <div className="st-tab-in mt-4 rounded-2xl border border-success/40 bg-success/8 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-success">
              <Truck className="h-4 w-4" aria-hidden />
              Commande validée (simulation)
            </p>
            <p className="mt-1 text-xs text-muted">
              Dans ALTAIR, le fournisseur reçoit le bon de commande en PDF par e-mail et la livraison apparaît dans vos
              réceptions à contrôler.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

/* ── Pointeuse : arrivée et départ, écart avec le planning ─────────────────────────────────────────────────────────── */
const CREW = [
  { name: "Camille Exemple", planned: "09:30", team: "Cuisine" },
  { name: "Alex Démo", planned: "11:00", team: "Salle" },
  { name: "Lou Essai", planned: "18:30", team: "Salle" },
];

function ClockDemo() {
  const [state, setState] = useState<Record<string, { in?: string; out?: string }>>({});
  const now = () => new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const punch = (name: string) =>
    setState((s) => {
      const c = s[name] ?? {};
      return { ...s, [name]: !c.in ? { in: now() } : !c.out ? { ...c, out: now() } : c };
    });
  const present = Object.values(state).filter((c) => c.in && !c.out).length;
  return (
    <div>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {[
          ["Présents", present],
          ["Attendus aujourd'hui", CREW.length],
          ["Pointages du jour", Object.values(state).reduce((s, c) => s + (c.in ? 1 : 0) + (c.out ? 1 : 0), 0)],
        ].map(([l, v]) => (
          <div
            key={l as string}
            className="flex flex-col justify-between rounded-card border border-border bg-surface p-3 shadow-xs sm:p-5"
          >
            <p className="text-xs text-muted">{l}</p>
            <p className="num mt-1 font-display text-3xl font-extrabold">{v}</p>
          </div>
        ))}
      </div>
      <ul className="mt-4 grid gap-3 md:grid-cols-3">
        {CREW.map((c) => {
          const st = state[c.name] ?? {};
          return (
            <li key={c.name} className="rounded-card border border-border bg-surface p-5 shadow-xs">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--mod-rh-soft)] font-display text-sm font-bold text-[var(--mod-rh)]">
                  {c.name
                    .split(" ")
                    .map((w) => w[0])
                    .join("")}
                </span>
                <div>
                  <p className="text-sm font-semibold">{c.name}</p>
                  <p className="num text-xs text-muted">
                    {c.team} · prévu à {c.planned}
                  </p>
                </div>
              </div>
              <dl className="num mt-4 grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-xl bg-surface-2 p-2.5">
                  <dt className="text-xs text-muted">Arrivée</dt>
                  <dd className="font-semibold">{st.in ?? "—"}</dd>
                </div>
                <div className="rounded-xl bg-surface-2 p-2.5">
                  <dt className="text-xs text-muted">Départ</dt>
                  <dd className="font-semibold">{st.out ?? "—"}</dd>
                </div>
              </dl>
              <button
                type="button"
                disabled={!!st.out}
                onClick={() => punch(c.name)}
                className={`mt-4 h-11 w-full rounded-full text-sm font-semibold text-white disabled:bg-surface-3 disabled:text-muted ${st.in ? "bg-[var(--mod-achats)]" : "bg-accent shadow-accent"}`}
              >
                {st.out ? "Journée terminée" : st.in ? "Pointer le départ" : "Pointer l'arrivée"}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs text-muted">
        Sur la vraie borne, chaque pointage demande une signature, et une photo de contrôle selon votre réglage. Elles
        sont effacées après trente et un jours.
      </p>
    </div>
  );
}
