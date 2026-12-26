"use client";
/**
 * Panneau « Heures, coûts et productivité » sous la grille du planning (v0.361, demande du porteur du 12/12) :
 * il s'ouvre en bas de l'écran, à côté du planning (plus de fenêtre par-dessus), colonnes alignées sur les jours
 * de la grille. Chaque modification d'un shift rafraîchit la page : les chiffres changent aussitôt, la case modifiée
 * clignote et prend la couleur de l'objectif (vert = tenu, rouge = dépassé). Deux vues : Budget (prévu) et Réel.
 * Objectifs modifiables sur place : masse salariale max (% des ventes), productivité minimale, heures max de la semaine.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BarChart3, ChevronDown, ChevronUp, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { fmtHours } from "@/lib/team/planning";
import { DAY3, Flash, eur, num, vueDuPanneau, type DockProps, type Vue } from "./stats-dock-commun";
import {
  LigneCout,
  LigneHeures,
  LignePourcentage,
  LigneProductivite,
  LigneVentes,
  PiedDuPanneau,
} from "./stats-dock-lignes";
import { PeriodSwitch } from "./stats-dock-saisies";

/* ───────────── État ouvert / réduit / fermé, partagé entre le bouton de la barre et le panneau ───────────── */

type DockState = "ferme" | "ouvert" | "reduit";
const KEY = "altair.planning.panneau";
const listeners = new Set<() => void>();
const read = (): DockState => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "ouvert" || v === "reduit" ? v : "ferme";
  } catch {
    return "ferme";
  }
};
const write = (v: DockState) => {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* navigation privée */
  }
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  const storage = (e: StorageEvent) => {
    if (e.key === KEY) l();
  };
  window.addEventListener("storage", storage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", storage);
  };
};
const useDock = () => useSyncExternalStore(subscribe, read, () => "ferme" as DockState);

/** Écran bas : le panneau n'est plus collé, il s'ouvre sous la grille. On y amène l'écran, sinon rien ne semble se passer. */
const montrer = () =>
  requestAnimationFrame(() => {
    const dock = document.getElementById("planning-stats-dock");
    if (dock && getComputedStyle(dock).position === "static") dock.scrollIntoView({ block: "center" });
  });

/** Bouton de la barre du planning : ouvre ou ferme le panneau du bas. */
export function StatsDockToggle({ title }: { title: string }) {
  const state = useDock();
  const open = state !== "ferme";
  return (
    <button
      type="button"
      onClick={() => {
        write(open ? "ferme" : "ouvert");
        if (!open) montrer();
      }}
      aria-expanded={open}
      aria-controls="planning-stats-dock"
      aria-label={title}
      title={title}
      data-stats-toggle
      className={cn(
        "inline-flex h-10 min-w-9 items-center justify-center gap-1.5 rounded-btn border border-border bg-surface px-2 text-meta font-semibold text-fg shadow-xs hover:bg-surface-2",
        open && "border-accent bg-accent-soft text-accent",
      )}
    >
      <BarChart3 className="h-4 w-4" aria-hidden />
      {/* UX-38 (lot 4) : libellé court sur grand écran. */}
      <span className="hidden 2xl:inline" aria-hidden>
        Chiffres
      </span>
    </button>
  );
}

/* ───────────── Panneau ───────────── */

export function PlanningStatsDock(p: DockProps) {
  const state = useDock();
  const [mode, setMode] = useState<"budget" | "reel">("budget");
  const body = useRef<HTMLDivElement>(null);

  // Défilement horizontal synchronisé avec la grille (petits écrans) : les colonnes restent sous les bons jours.
  useEffect(() => {
    const grid = document.querySelector("[data-planning-grid]")?.parentElement;
    const mine = body.current;
    if (!grid || !mine) return;
    let lock = false;
    const sync = (from: HTMLElement, to: HTMLElement) => () => {
      if (lock) return;
      lock = true;
      to.scrollLeft = from.scrollLeft;
      requestAnimationFrame(() => {
        lock = false;
      });
    };
    const a = sync(grid, mine),
      b = sync(mine, grid);
    mine.scrollLeft = grid.scrollLeft;
    grid.addEventListener("scroll", a, { passive: true });
    mine.addEventListener("scroll", b, { passive: true });
    return () => {
      grid.removeEventListener("scroll", a);
      mine.removeEventListener("scroll", b);
    };
  }, [state]);

  if (state === "ferme") return null;
  const v = vueDuPanneau(p, mode);
  const { reel } = v;
  const seg = (on: boolean) =>
    cn(
      "rounded-full px-3 py-1 text-xs font-semibold",
      on ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg",
    );

  return (
    <section
      id="planning-stats-dock"
      aria-label={p.title}
      data-stats-dock={mode}
      // Au doigt : 60 % de l'écran au plus, au-dessus des onglets ; il cachait toute la grille (audit 360°, chantier 11).
      className="sticky [@media(max-height:640px)]:static bottom-[var(--tabbar-h,0px)] z-20 mt-3 flex max-h-[60dvh] flex-col lg:pointer-fine:max-h-none rounded-t-tile border border-border bg-surface shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] print:hidden"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <div className="flex rounded-full bg-surface-3 p-0.5" role="tablist" aria-label="Prévu ou réel">
          <button
            type="button"
            role="tab"
            aria-selected={!reel}
            onClick={() => setMode("budget")}
            className={seg(!reel)}
            data-dock-mode="budget"
          >
            Budget
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reel}
            onClick={() => setMode("reel")}
            className={seg(reel)}
            data-dock-mode="reel"
          >
            Réel
          </button>
        </div>
        <h2 className="text-lead font-semibold text-fg max-sm:sr-only">{p.title}</h2>
        {state === "reduit" && <Summary v={v} />}
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => write(state === "reduit" ? "ouvert" : "reduit")}
            aria-label={state === "reduit" ? "Agrandir le panneau" : "Réduire le panneau"}
            title={state === "reduit" ? "Agrandir" : "Réduire"}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
            data-dock-collapse
          >
            {state === "reduit" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => write("ferme")}
            aria-label="Fermer le panneau"
            title="Fermer"
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {state === "ouvert" && (
        <>
          <div ref={body} className="min-h-0 overflow-auto">
            <TableauDuPanneau p={p} v={v} />
          </div>
          <PiedDuPanneau p={p} v={v} />
        </>
      )}
    </section>
  );
}

function TableauDuPanneau({ p, v }: { p: DockProps; v: Vue }) {
  const { s } = v;
  return (
    <table className="w-full min-w-[1160px] table-fixed border-collapse text-xs" data-stats-table>
      <thead>
        <tr className="border-b border-border/60 text-xs text-muted">
          <th className="w-56 px-3 py-1 text-left font-medium sm:w-72">
            <PeriodSwitch {...p} />
          </th>
          {s.days.map((d, i) => (
            <th key={d.date} className="border-l border-border/60 px-2 py-1 text-center font-medium">
              <span className={cn("rounded-full px-2 py-px", d.date === p.today && "bg-fg font-semibold text-bg")}>
                {DAY3[i]} {Number(d.date.slice(8, 10))}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="[&_td]:border-l [&_td]:border-border/60 [&_td]:px-2 [&_td]:py-1 [&_td]:text-center [&_tr]:border-b [&_tr]:border-border/60">
        <LigneVentes p={p} v={v} />
        <LigneHeures p={p} v={v} />
        <LigneProductivite p={p} v={v} />
        <LigneCout p={p} v={v} />
        <LignePourcentage p={p} v={v} />
      </tbody>
    </table>
  );
}

function Summary({ v }: { v: Vue }) {
  const { w: c, reel, tone, hoursOk, prodOk, pctOk } = v;
  return (
    <span className="num flex flex-wrap items-center gap-x-3 text-xs" data-dock-summary>
      <span>
        {reel ? "Travaillé" : "Planifié"}{" "}
        <Flash v={String(c.plannedMinutes)} className={cn("font-semibold", tone(hoursOk(c)))}>
          {fmtHours(c.plannedMinutes)}
        </Flash>
        {c.maxMinutes !== null && <span className="text-muted"> / {fmtHours(c.maxMinutes)}</span>}
      </span>
      <span>
        Productivité{" "}
        <Flash v={c.productivity ?? ""} className={cn("font-semibold", tone(prodOk(c)))}>
          {c.productivity ? `${num(c.productivity)} €/h` : "—"}
        </Flash>
      </span>
      <span>
        Coût{" "}
        <Flash v={c.cost ?? ""} className="font-semibold">
          {c.cost ? eur(c.cost) : "—"}
        </Flash>
      </span>
      <span>
        % ventes{" "}
        <Flash v={c.costPct ?? ""} className={cn("font-semibold", tone(pctOk(c)))}>
          {c.costPct ? `${num(c.costPct)} %` : "—"}
        </Flash>
      </span>
    </span>
  );
}
