"use client";
/** Colonne de droite de la borne : les shifts du jour, par ordre alphabétique. */

import { memo, useRef, useState } from "react";
import { KIOSK_STATUS_LABEL } from "@/lib/team/emargement";
import type { KioskCard } from "@/lib/services/team/emargement";
import { STATUS_CLASS, plannedText, plannedBreak, fold } from "./borne-commun";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
type Ouvrir = (c: KioskCard) => void;

/** Une carte : la toucher ouvre le détail du shift. */
function CarteShift({ c, firstOfLetter, ouvrir }: { c: KioskCard; firstOfLetter: boolean; ouvrir: Ouvrir }) {
  return (
    <li
      data-kiosk-card={c.status}
      data-letter={firstOfLetter ? fold(c.name).charAt(0) : undefined}
      className="scroll-mt-2"
    >
      <button
        type="button"
        onClick={() => ouvrir(c)}
        className="flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-left shadow-xs transition hover:border-border-strong active:scale-[0.99] touch-manipulation"
      >
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent-soft text-sm font-bold text-accent"
          aria-hidden
        >
          {c.initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-fg [overflow-wrap:anywhere]">{c.name}</span>
          <span className="block text-sm text-muted">
            {plannedText(c)
              ? `Planifié : ${plannedText(c)}${plannedBreak(c) ? ` | Pause : ${plannedBreak(c)} min` : ""}`
              : `${c.team} · pas de shift prévu`}
          </span>
        </span>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${STATUS_CLASS[c.status]}`}>
          {c.planned.length
            ? KIOSK_STATUS_LABEL[c.status]
            : c.status === "en_cours" || c.status === "en_pause"
              ? KIOSK_STATUS_LABEL[c.status]
              : "Pointer"}
        </span>
      </button>
    </li>
  );
}

/** La première carte de chaque lettre sert de repère à l'index. */
function avecInitiales(list: KioskCard[], ouvrir: Ouvrir) {
  const seen = new Set<string>();
  return list.map((c) => {
    const l = fold(c.name).charAt(0);
    const first = !seen.has(l);
    seen.add(l);
    return <CarteShift key={c.employeeId} c={c} firstOfLetter={first} ouvrir={ouvrir} />;
  });
}

/** Mémorisée : l'horloge de la borne avance chaque seconde, pas cette liste. */
export const ShiftsDuJour = memo(function ShiftsDuJour({
  planned,
  others,
  notArrived,
  missing,
  ouvrir,
}: {
  planned: KioskCard[];
  others: KioskCard[];
  notArrived: KioskCard[];
  missing: (c: KioskCard) => boolean;
  ouvrir: Ouvrir;
}) {
  const [tab, setTab] = useState<"all" | "late">("all");
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastJump = useRef({ letter: "", n: 0 });
  const shown = tab === "late" ? planned.filter(missing) : planned;
  const letters = new Set([...shown, ...(tab === "all" ? others : [])].map((c) => fold(c.name).charAt(0)));
  const jump = (l: string) => {
    // Une initiale peut être dans les deux listes (prévus, puis sans shift) : toucher à nouveau la lettre passe à la suivante.
    const found = [...(listRef.current?.querySelectorAll<HTMLElement>(`[data-letter="${l}"]`) ?? [])];
    const n = lastJump.current.letter === l ? (lastJump.current.n + 1) % Math.max(found.length, 1) : 0;
    lastJump.current = { letter: l, n };
    found[n]?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-col rounded-3xl border border-border bg-surface-2/60 p-3 sm:p-4 sm:pr-9"
      aria-label="Shifts du jour"
    >
      <div
        role="tablist"
        aria-label="Filtrer les shifts"
        className="mb-4 inline-flex self-start rounded-full bg-surface-3 p-1"
      >
        {(
          [
            ["all", `Tous les shifts`],
            ["late", `Pas pointé (${notArrived.length})`],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`min-h-11 rounded-full px-5 text-sm font-semibold touch-manipulation ${tab === k ? "bg-surface text-fg shadow-xs" : "text-muted"}`}
          >
            {l}
          </button>
        ))}
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pr-1">
        {!shown.length && !(tab === "all" && others.length) ? (
          <p className="rounded-2xl border border-dashed border-border-strong bg-surface/60 p-6 text-center text-muted">
            {tab === "late" ? "Personne n'est en retard." : "Aucun shift prévu aujourd'hui dans le planning."}
          </p>
        ) : (
          <>
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              {avecInitiales(shown, ouvrir)}
            </ul>
            {tab === "all" && others.length > 0 && (
              <>
                <h2 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wider text-muted">
                  Autres salariés (sans shift prévu aujourd&apos;hui)
                </h2>
                <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  {avecInitiales(others, ouvrir)}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      {/* Seulement les initiales présentes, à 44 px ; grande équipe : elles se resserrent (24 px au moins) pour rester toutes visibles. */}
      <nav aria-label="Index alphabétique" className="absolute inset-y-4 right-0 hidden sm:block">
        {/* Tablette debout : la page défile, l'index la suit. */}
        <div className="sticky top-4 flex max-h-[min(100%,calc(100dvh-2rem))] flex-col items-center overflow-y-auto">
          {LETTERS.filter((l) => letters.has(l)).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => jump(l)}
              className="flex h-11 min-h-6 w-9 items-center justify-center text-sm font-semibold leading-none text-fg touch-manipulation"
            >
              {l}
            </button>
          ))}
        </div>
      </nav>
    </section>
  );
});
