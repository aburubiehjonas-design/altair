"use client";
import { memo } from "react";
/**
 * Lignes de la vue mois de la feuille de présence (audit vitesse du 21/12). Même rendu qu'avant, mais chaque case
 * arrive sous forme de données compactes (déjà calculées côté serveur) au lieu d'un arbre React complet : la page
 * pèse nettement moins lourd. Les 8 premiers salariés sont dans le HTML, les autres arrivent juste après (useStaged).
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { useStaged } from "@/components/ui/use-staged";

/**
 * Une case : null (rien), absence `["a", code, fond, texte, titre]`
 * ou heures `["h", texte, réalisé, barré, pastille, titre]`.
 */
export type MonthCellData =
  null | ["a", string, string, string, string] | ["h", string, boolean, boolean, string, string];

export interface MonthRowData {
  id: string;
  name: string;
  team: string;
  worked: string;
  planned: string;
  emarged: number;
  present: number;
  /** Infobulle « 2 jours prévus sans pointage », ou null. */
  missing: string | null;
  /** Signature du planning, sous le nom, rendue côté serveur (image de signature comprise). */
  signature: ReactNode;
  cells: { date: string; weekend: boolean; d: MonthCellData }[];
}

function Cell({ d }: { d: MonthCellData }) {
  if (!d) return null;
  if (d[0] === "a")
    return (
      <span
        className="block rounded px-0.5 py-1 text-center text-xs font-bold"
        style={{ background: d[2], color: d[3] }}
        title={d[4]}
      >
        {d[1]}
      </span>
    );
  return (
    <span className="relative block py-1 text-center text-xs leading-tight" title={d[5]}>
      <span className={cn(d[2] ? "font-semibold text-fg" : "text-muted", d[3] && "line-through")}>
        {/* « 8h » au-dessus de « 40 » sauf sur grand écran : 31 jours lisibles sans défiler (C02-200). */}
        {d[1].slice(0, d[1].indexOf("h") + 1)}
        <span className="block 2xl:inline">{d[1].slice(d[1].indexOf("h") + 1)}</span>
      </span>
      {d[4] && <span className={cn("absolute right-0 top-0 h-1.5 w-1.5 rounded-full", d[4])} aria-hidden />}
    </span>
  );
}

export function MonthRows({ rows }: { rows: MonthRowData[] }) {
  const n = useStaged(rows.length, 8, 40);
  return (
    <>
      {(n < rows.length ? rows.slice(0, n) : rows).map((r) => (
        <MonthRow key={r.id} r={r} />
      ))}
    </>
  );
}

/** Gardée telle quelle pendant que les lignes suivantes s'écrivent. */
const MonthRow = memo(function MonthRow({ r }: { r: MonthRowData }) {
  return (
    <tr className="border-b border-border/70" data-presence-row={r.name}>
      <td className="sticky left-0 z-10 border-b border-border/70 bg-surface px-3 py-1.5">
        <Link href={`/equipe/${r.id}`} className="font-medium hover:underline">
          {r.name}
        </Link>
        <p className="text-xs text-muted">{r.team}</p>
        {/* Sous le nom, pas dans une colonne à part : les 31 jours tiennent sur un ordinateur portable (C02-200). */}
        {r.signature}
      </td>
      <td className="num whitespace-nowrap border-b border-l border-border/70 px-2 text-right text-xs leading-tight">
        <p className="font-semibold">{r.worked}</p>
        <p className="text-xs text-muted">prévu {r.planned}</p>
        {(r.present > 0 || !r.missing) && (
          <p className="text-xs text-muted">
            émargé {r.emarged}/{r.present} j
          </p>
        )}
        {/* Écrit, pas en infobulle : « émargé 0/0 j » en rouge ne disait pas quoi regarder (C02-276). */}
        {r.missing && <p className="text-xs font-semibold text-ko-bright">{r.missing}</p>}
      </td>
      {r.cells.map((c) => (
        <td
          key={c.date}
          className={cn("border-b border-l border-border/70 2xl:px-0.5", c.weekend && "bg-surface-2/40")}
        >
          <Cell d={c.d} />
        </td>
      ))}
    </tr>
  );
});
