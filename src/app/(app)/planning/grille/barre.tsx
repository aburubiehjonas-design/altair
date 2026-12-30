"use client";
/** Barre d'outils du planning. */
import { motsTapes, sansAccent } from "@/lib/format/sans-accent";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { quickDeleteShifts } from "../actions";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { useGrid, useLive } from "./etat";
import { useRun } from "./gestes";
import { btn, btnGhost } from "./fenetre";

/** Bouton « Sélectionner » puis barre « Supprimer N shifts » : suppression de plusieurs shifts cochés sur la grille. */
export function SelectionBar() {
  const g = useGrid();
  const selecting = useLive((l) => l.bar);
  const selected = useLive((l) => l.selected);
  const { pending, run } = useRun();
  if (!g.canManage) return null;
  if (!selecting)
    return (
      <button
        type="button"
        onClick={() => g.setSelecting(true)}
        data-select-shifts
        className="h-10 rounded-btn border border-border bg-surface px-3 text-meta font-medium text-fg shadow-xs hover:bg-surface-2"
      >
        Sélectionner
      </button>
    );
  const n = selected.size;
  return (
    <div
      className="flex items-center gap-2 rounded-btn border border-accent/40 bg-accent-soft px-2 py-1 text-meta"
      data-selection-bar
    >
      <span className="font-medium text-accent">
        {n} shift{n > 1 ? "s" : ""} coché{n > 1 ? "s" : ""}
      </span>
      <button
        type="button"
        disabled={!n || pending}
        className={cn(btn, "bg-danger text-white hover:opacity-90")}
        onClick={() => {
          // Cochés puis semaine changée : ils restent cochés, la question le dit (C12-251).
          const away = [...selected].filter((id) => !document.querySelector(`[data-shift-id="${id}"]`)).length;
          void askConfirm(
            `Supprimer ${n} shift${n > 1 ? "s" : ""}${away ? `, dont ${away} hors de la semaine affichée` : ""} ? Les shifts déjà validés sont supprimés aussi (trace au journal).`,
          ).then((ok) => {
            if (ok)
              run(quickDeleteShifts([...selected], [...selected].map(g.history.seen)), (r) => {
                if (r.ok) g.setSelecting(false);
              });
          });
        }}
      >
        Supprimer
      </button>
      <button type="button" onClick={() => g.setSelecting(false)} className={btnGhost}>
        Annuler
      </button>
    </div>
  );
}

/** Recherche d'un collaborateur : masque les autres lignes (filtre CSS, aucun rechargement). */
export function EmployeeSearch() {
  const [q, setQ] = useState("");
  // La lettre s'affiche d'abord, les lignes suivent une fois la main levée : avec 100 salariés, les masquer ou les remontrer
  // prenait jusqu'à 0,3 s à un téléphone, à chaque lettre (C10-182).
  const [cherche, setCherche] = useState("");
  useEffect(() => {
    const id = setTimeout(() => setCherche(q), 120);
    return () => clearTimeout(id);
  }, [q]);
  // Chaque mot, dans n'importe quel ordre : « Dupont Marie » garde « Marie Dupont » (C11-163).
  const mots = motsTapes(sansAccent(cherche).replace(/["\\]/g, ""));
  return (
    <>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Chercher un salarié"
        aria-label="Chercher un salarié"
        className="h-10 w-56 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1 rounded-btn border border-border bg-surface px-3 text-meta text-fg placeholder:text-muted focus:border-accent focus:outline-none"
      />
      {mots.length > 0 && (
        <style>{`[data-employee-name]:not(${mots.map((m) => `[data-employee-name*="${m}"]`).join("")}){display:none}`}</style>
      )}
    </>
  );
}

/** Choix de l'établissement : la page change dès la sélection. */
export function EstablishmentSelect({
  options,
  value,
  hrefFor,
}: {
  options: { id: string; name: string }[];
  value: string;
  hrefFor: Record<string, string>;
}) {
  const router = useRouter();
  return (
    <select
      aria-label="Établissement"
      value={value}
      onChange={(e) => router.push(hrefFor[e.target.value]!)}
      className="h-10 max-w-[220px] min-w-0 max-sm:flex-1 rounded-btn border border-border bg-surface px-2 text-meta font-medium text-fg focus:border-accent focus:outline-none"
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

/** Menu « … » : actions moins fréquentes, sans encombrer la barre. */
export function MoreMenu({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, []);
  return (
    <details ref={ref} className="relative" data-more-menu>
      <summary
        aria-label="Autres actions"
        title="Autres actions"
        className="grid h-10 w-9 cursor-pointer list-none place-items-center justify-center rounded-btn border border-border bg-surface text-fg shadow-xs hover:bg-surface-2 [&::-webkit-details-marker]:hidden"
      >
        <span aria-hidden className="text-base leading-none">
          ⋯
        </span>
      </summary>
      <div
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest("a[href]") && ref.current) ref.current.open = false;
        }}
        className="absolute right-0 z-30 mt-1 w-64 space-y-0.5 rounded-xl border border-border bg-surface p-1.5 text-meta shadow-pop"
      >
        {children}
      </div>
    </details>
  );
}

/**
 * Semaine affichée : un clic ouvre un calendrier pour aller directement à n'importe quel jour, passé ou à venir
 * (la semaine qui le contient s'affiche ; en vue jour, ce jour-là).
 */
export function WeekPicker({
  label,
  value,
  base,
  vue,
}: {
  label: string;
  value: string;
  base: string;
  vue: "semaine" | "jour" | "heures";
}) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const go = (d: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    router.push(
      `${base}&semaine=${d}${vue === "jour" ? `&vue=jour&jour=${d}` : vue === "heures" ? "&vue=heures" : ""}`,
      { scroll: false },
    );
  };
  return (
    <span className="relative inline-flex max-sm:flex-1" data-week-picker>
      <button
        type="button"
        title="Choisir une date"
        aria-label={`Semaine affichée : ${label}. Choisir une autre date`}
        onClick={() => {
          const i = ref.current;
          if (!i) return;
          try {
            i.showPicker();
          } catch {
            i.focus();
          }
        }}
        className="num flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-3 text-meta font-medium shadow-xs hover:bg-surface-2 max-sm:w-full"
      >
        {label}
      </button>
      <input
        // Semaine changée par les flèches : le calendrier repart de la semaine affichée.
        key={value}
        ref={ref}
        type="date"
        defaultValue={value}
        aria-label="Aller à la date"
        tabIndex={-1}
        onChange={(e) => go(e.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
      />
    </span>
  );
}
