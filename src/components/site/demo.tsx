"use client";
import { useMemo, useRef, useState } from "react";
import {
  ArrowRight,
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
import { DAYS, SHIFTS, STAFF, WEEK } from "@/lib/site/demo-semaine";
import { formatEuros } from "@/lib/site/format";
import { pluriel } from "@/lib/format/pluriel";
import { SiteLink } from "@/components/site/link";

/**
 * Démonstration publique (v0.310) : un bac à sable qui reprend les gestes des vrais écrans d'ALTAIR avec des données
 * FICTIVES. Tout reste dans la page : aucun compte, aucune requête, aucune écriture en base. Ce n'est pas le mode
 * « Démonstration » de l'application (retiré en v0.199 et non réintroduit).
 */
/** Bouton d'un geste déjà fait : il dit le résultat au lieu de reproposer l'action. */
const DONE = "bg-success/12 text-success";
type Tab = "haccp" | "planning" | "achats" | "pointeuse";
const TABS: { id: Tab; label: string; icon: typeof ShieldCheck; color: string; soft: string }[] = [
  { id: "haccp", label: "HACCP", icon: ShieldCheck, color: "var(--mod-haccp)", soft: "var(--mod-haccp-soft)" },
  { id: "planning", label: "Planning", icon: CalendarRange, color: "var(--mod-rh)", soft: "var(--mod-rh-soft)" },
  { id: "achats", label: "Commander", icon: PackageSearch, color: "var(--mod-achats)", soft: "var(--mod-achats-soft)" },
  { id: "pointeuse", label: "Pointeuse", icon: Timer, color: "var(--mod-rh)", soft: "var(--mod-rh-soft)" },
];

export function DemoSandbox({ signupOpen }: { signupOpen: boolean }) {
  const [tab, setTab] = useState<Tab>("haccp");
  const [run, setRun] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const suivant = TABS[TABS.findIndex((t) => t.id === tab) + 1];
  /** Geste suivant : l'onglet s'ouvre et reçoit le focus, la page remonte au début de la démonstration. */
  const passer = (id: Tab) => {
    setTab(id);
    document.getElementById(`demo-tab-${id}`)?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "start" });
  };
  return (
    <div ref={box} className="st-browser st-demo mx-auto max-w-[1080px]">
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
        <div className="st-demo-suite border-t border-border">
          <button
            type="button"
            onClick={() => setRun(run + 1)}
            className="inline-flex items-center gap-2 text-sm font-semibold text-muted sm:hidden"
          >
            <RotateCcw className="h-4 w-4" aria-hidden />
            Recommencer
          </button>
          {suivant ? (
            <button
              type="button"
              onClick={() => passer(suivant.id)}
              className="inline-flex items-center gap-2 text-sm font-semibold text-accent"
            >
              Suivant : {suivant.label}
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          ) : signupOpen ? (
            <SiteLink href="/inscription" className="inline-flex items-center gap-2 text-sm font-semibold text-accent">
              Créer mon compte
              <ArrowRight className="h-4 w-4" aria-hidden />
            </SiteLink>
          ) : (
            <button
              type="button"
              onClick={() => passer("haccp")}
              className="inline-flex items-center gap-2 text-sm font-semibold text-accent"
            >
              Revenir au premier geste
              <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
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
  /** Le bouton « Enregistrer » disparaît une fois utilisé : le focus passe à la suite, il ne retombe pas en haut de page. */
  const suivre = (id: string) =>
    requestAnimationFrame(() => document.getElementById(`demo-releve-${id}`)?.focus({ preventScroll: true }));
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_1fr]">
      <div className="lg:col-span-2 flex flex-wrap items-center gap-5 rounded-card border border-border bg-surface p-5 shadow-xs">
        <Ring pct={pct} />
        {/* Texte agrandi : le compte passe sous l'anneau au lieu d'être coupé. */}
        <div className="min-w-0" style={{ flex: "1 1 8.5rem" }} aria-live="polite">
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
                      style={{ width: "min(96px, 27vw)" }}
                      className="num whitespace-nowrap text-center font-display text-lg font-bold"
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
                    <span
                      id={`demo-releve-${e.id}`}
                      tabIndex={-1}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-success"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden />
                      Enregistré avec l'heure
                    </span>
                  ) : !ok && asked[e.id] ? null : (
                    <button
                      type="button"
                      aria-label={`Enregistrer : ${e.name}`}
                      onClick={() => {
                        if (ok) setSaved({ ...saved, [e.id]: true });
                        else setAsked({ ...asked, [e.id]: true });
                        suivre(e.id);
                      }}
                      className="h-9 rounded-full bg-accent px-4 text-xs font-semibold text-white"
                    >
                      Enregistrer
                    </button>
                  )}
                </div>
                {!ok && !isSaved && asked[e.id] && (
                  <fieldset id={`demo-releve-${e.id}`} tabIndex={-1} className="mt-3" data-demo-action>
                    <legend className="text-sm font-semibold">Qu&apos;avez-vous fait ?</legend>
                    <div className="mt-2 grid gap-2">
                      {ACTIONS.map((a) => (
                        <button
                          key={a}
                          type="button"
                          onClick={() => {
                            setActions({ ...actions, [e.id]: a });
                            setSaved({ ...saved, [e.id]: true });
                            suivre(e.id);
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
const hm = (m: number) => `${Math.trunc(m / 60)}h${String(m % 60).padStart(2, "0")}`;

function ShiftButton({ v, who, day, r, court, onClick }: ShiftButtonProps) {
  const sh = SHIFTS[v];
  const tone = !sh
    ? "border-dashed border-border-strong text-muted"
    : sh.label === "Repos"
      ? "border-transparent bg-surface-3 text-muted"
      : r === 0
        ? "border-rust-light bg-[var(--mod-achats-soft)]"
        : "border-sky-3 bg-sky-soft";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${who}, ${day} : ${sh ? [sh.label, ...sh.hours].join(", ") : "vide"}. Changer`}
      className={`st-shift rounded-xl border text-xs ${tone}`}
    >
      {!sh && <span className="block text-center text-lg leading-none">+</span>}
      {sh && <span className="block font-semibold">{sh.label}</span>}
      {sh && court && sh.minutes > 0 && <span className="num block">{hm(sh.minutes)}</span>}
      {!court &&
        sh?.hours.map((h) => (
          <span key={h} className="num block whitespace-nowrap">
            {h}
          </span>
        ))}
    </button>
  );
}
type ShiftButtonProps = { v: number; who: string; day: string; r: number; court?: boolean; onClick: () => void };

function Ecart({ diff }: { diff: number }) {
  return (
    <span
      className={`num mt-1 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${diff === 0 ? "bg-success/12 text-success" : diff > 0 ? "bg-warning/12 text-warning" : "bg-danger/12 text-danger"}`}
    >
      {diff === 0 ? "Complet" : `${diff > 0 ? "+" : "−"}${hm(Math.abs(diff))}`}
    </span>
  );
}

function PlanningDemo() {
  const [grid, setGrid] = useState<number[][]>(WEEK);
  const [published, setPublished] = useState(false);
  const cycle = (r: number, d: number) => {
    setPublished(false);
    setGrid(grid.map((row, i) => (i === r ? row.map((v, j) => (j === d ? (v + 1) % SHIFTS.length : v)) : row)));
  };
  const totals = useMemo(() => grid.map((row) => row.reduce((s, v) => s + (SHIFTS[v]?.minutes ?? 0), 0)), [grid]);
  const diffs = STAFF.map((s, r) => (totals[r] ?? 0) - s.contract * 60);
  const complet = diffs.every((d) => d === 0);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2" aria-live="polite">
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${published ? "bg-success/12 text-success" : "bg-surface-3 text-muted"}`}
          >
            {published ? "Publié" : "Brouillon"}
          </span>
          <p className="text-sm text-muted">
            {published
              ? "Dans ALTAIR, l'équipe reçoit le planning."
              : complet
                ? "Les heures sont justes. Vous pouvez publier."
                : grid[2]?.[3] === 0
                  ? "Il manque un shift à Lou : touchez le jeudi."
                  : "Touchez une case pour changer le shift."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setPublished(true)}
          className={`h-10 rounded-full px-5 text-sm font-semibold ${published ? DONE : "bg-accent text-white shadow-accent"}`}
        >
          {published ? "Semaine publiée" : "Publier la semaine"}
        </button>
      </div>
      {/* Téléphone et tablette : les jours en lignes et l'équipe en colonnes, la semaine entière tient sans défilement latéral. */}
      <div className="mt-4 rounded-card border border-border bg-surface shadow-xs lg:hidden">
        <table className="st-semaine w-full border-collapse text-sm">
          <caption className="sr-only">Planning de la semaine, par jour</caption>
          <thead>
            <tr className="bg-surface-2 align-top">
              <td />
              {STAFF.map((s, r) => (
                <th key={s.name} scope="col" className="font-normal">
                  <span className="block font-semibold text-accent">{s.name.split(" ")[0]}</span>
                  <span className="num block text-xs text-muted">{hm(totals[r] ?? 0)}</span>
                  <Ecart diff={diffs[r] ?? 0} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS.map((day, d) => (
              <tr key={day} className="border-t border-border">
                <th scope="row" className="text-xs font-semibold">
                  {day}
                </th>
                {STAFF.map((s, r) => (
                  <td key={s.name}>
                    <ShiftButton v={grid[r]?.[d] ?? 0} who={s.name} day={day} r={r} court onClick={() => cycle(r, d)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div
        className="mt-4 hidden overflow-x-auto rounded-card border border-border bg-surface shadow-xs lg:block"
        role="region"
        aria-label="Planning de la semaine"
        tabIndex={0}
      >
        <table className="w-full min-w-[920px] table-fixed border-collapse text-left text-sm">
          <thead>
            <tr className="bg-surface-2">
              <th scope="col" className="w-[170px] p-3 font-semibold">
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
            {STAFF.map((s, r) => (
              <tr key={s.name} className="border-t border-border align-top">
                <th scope="row" className="p-3 font-normal">
                  <span className="block font-semibold text-accent">{s.name}</span>
                  <span className="num block text-xs text-muted">
                    {s.team} · {hm(totals[r] ?? 0)} / {s.contract}h
                  </span>
                  <Ecart diff={diffs[r] ?? 0} />
                </th>
                {DAYS.map((day, d) => (
                  <td key={day} className="p-1">
                    <ShiftButton v={grid[r]?.[d] ?? 0} who={s.name} day={day} r={r} onClick={() => cycle(r, d)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-xs text-muted">
        <span className="lg:hidden">
          Matin de 9h30 à 14h30, soir de 18h30 à 23h00, coupure de 10h00 à 14h30 puis de 18h30 à 22h30.{" "}
        </span>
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
          Grossiste fictif
          <span className="mt-1 block text-sm font-normal text-muted">Livre mardi, jeudi et samedi</span>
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
                  <p className="text-xs text-muted">{p.pack}</p>
                  <p className="num whitespace-nowrap text-xs font-semibold">{formatEuros(p.cents)}</p>
                </div>
                {n === 0 ? (
                  <button
                    type="button"
                    aria-label={`Ajouter : ${p.name}`}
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
      <section aria-label="Votre panier" className="rounded-card border border-border bg-surface p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold">Votre panier</h3>
          <span className="num rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold">{count}</span>
        </div>
        <div className="mt-4 flex items-baseline justify-between">
          <p className="text-sm text-muted">Total HT</p>
          <p className="num font-display text-3xl font-extrabold tracking-[-0.03em]" aria-live="polite">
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
          disabled={count === 0}
          onClick={() => setSent(true)}
          className={`mt-5 h-11 w-full rounded-full text-sm font-semibold disabled:opacity-45 disabled:shadow-none ${sent ? DONE : "bg-accent text-white shadow-accent"}`}
        >
          {sent ? "Commande validée" : "Valider la commande"}
        </button>
        <div role="status">
          {sent && (
            <div className="st-tab-in mt-4 rounded-2xl border border-success/40 bg-success/8 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-success">
                <Truck className="h-4 w-4" aria-hidden />
                C&apos;est une simulation&nbsp;: rien n&apos;est parti
              </p>
              <p className="mt-1 text-xs text-muted">
                Dans ALTAIR, le fournisseur reçoit le bon de commande en PDF par e-mail et la livraison apparaît dans
                vos réceptions à contrôler.
              </p>
            </div>
          )}
        </div>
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
  // Heure écrite à la main : le premier `toLocaleTimeString` bloquait un téléphone lent 0,1 s au toucher.
  const now = () => {
    const d = new Date();
    return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
  };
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
                  <dd className="font-semibold">{st.in ?? "À venir"}</dd>
                </div>
                <div className="rounded-xl bg-surface-2 p-2.5">
                  <dt className="text-xs text-muted">Départ</dt>
                  <dd className="font-semibold">{st.out ?? "À venir"}</dd>
                </div>
              </dl>
              <button
                type="button"
                aria-disabled={!!st.out}
                aria-label={`${st.out ? "Journée terminée" : st.in ? "Pointer le départ" : "Pointer l'arrivée"} : ${c.name}`}
                onClick={() => punch(c.name)}
                className={`mt-4 h-11 w-full rounded-full text-sm font-semibold ${st.out ? "bg-surface-3 text-muted" : st.in ? "bg-[var(--mod-achats)] text-white" : "bg-accent text-white shadow-accent"}`}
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
