"use client";
import { deNom } from "@/lib/format/lieu";
import { memo } from "react";
import { AlertTriangle } from "lucide-react";
import type { PreviewRow } from "./actions";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";

export type RowStatus = { label: string; tone: "danger" | "warning" | "success" | "neutral" | "info" };
/** Ligne reconnue, avec un prix : elle peut être appliquée. */
export const applicable = (r: PreviewRow) => r.itemId !== null && r.newPrice !== null;

const fr = (v: string) => v.replace(".", ",");
const eur = (v: string | null) => {
  if (v === null) return "—";
  const [i = "0", f = ""] = v.split(".");
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${f.replace(/0+$/, "").padEnd(2, "0")} €`;
};

/** D'où vient la TVA d'une ligne, dit sous le choix. */
const VAT_FROM = { fichier: "du fichier", fiche: "de la fiche", famille: "selon la famille" } as const;

/** Produit du catalogue lié à cette ligne. */
function ProduitLie({
  x,
  vat,
  lue,
  onVat,
  vatOptions,
}: {
  x: PreviewRow;
  vat: string | undefined;
  lue: NonNullable<PreviewRow["vat"]>;
  onVat: (row: PreviewRow, rate: string) => void;
  vatOptions: { value: string; label: string }[];
}) {
  return (
    <span className="inline-block">
      <select
        aria-label={`TVA ${deNom(x.itemName ?? x.proposal?.name ?? "ce produit")}`}
        value={vat ?? lue.rate}
        onChange={(e) => onVat(x, e.target.value)}
        className={cn(
          "h-11 rounded-lg border bg-surface px-2 text-sm lg:h-9",
          (vat ?? lue.rate) ? "border-border" : "border-warning",
        )}
        data-price-vat
      >
        <option value="">À choisir</option>
        {vatOptions.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <span className="block text-xs text-muted">
        {vat !== undefined && vat !== lue.rate ? "choisie ici" : lue.from ? VAT_FROM[lue.from] : "inconnue"}
        {lue.before &&
          lue.before !== (vat ?? lue.rate) &&
          `, avant : ${vatOptions.find((o) => o.value === lue.before)?.label ?? lue.before}`}
      </span>
    </span>
  );
}

/** Une ligne du fichier, redessinée seulement quand sa case change (une mercuriale compte des centaines de lignes). */
export const PriceRow = memo(function PriceRow({
  row: x,
  status,
  checked,
  onToggle,
  vat,
  vatOptions,
  onVat,
}: {
  row: PreviewRow;
  /** Taux choisi à la main ; absent = celui proposé. */
  vat: string | undefined;
  vatOptions: { value: string; label: string }[];
  onVat: (row: PreviewRow, rate: string) => void;
  status: RowStatus;
  checked: boolean;
  onToggle: (line: number) => void;
}) {
  const ok = applicable(x);
  return (
    <tr className={cn(x.status === "hausse_forte" && "bg-danger/8", !ok && "text-muted")}>
      <td>
        {ok ? (
          <input
            type="checkbox"
            aria-label={`Appliquer ${x.itemName}`}
            checked={checked}
            onChange={() => onToggle(x.line)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
        ) : x.proposal ? (
          <input
            type="checkbox"
            aria-label={`Créer ${x.proposal.name}`}
            checked={checked}
            onChange={() => onToggle(x.line)}
            className="h-4 w-4 accent-[var(--accent)]"
            data-price-create
          />
        ) : null}
      </td>
      <td>
        <span className="font-medium">{x.name ?? x.ref}</span>
        {x.ref && x.name && <span className="ml-1.5 text-xs text-muted">{x.ref}</span>}
        <span className="block text-xs text-muted">
          {x.place ?? `ligne ${x.line}`} · {x.rawPrice.replace(/^(\d+)\.(\d+)$/, "$1,$2") || "sans prix"}
          {x.fileUnit && ` · ${x.fileUnit}`}
        </span>
      </td>
      <td data-label="Produit ALTAIR">
        {x.itemName ? (
          <>
            {x.itemName}
            <span className="block text-xs text-muted">par {x.matchedBy === "ref" ? "référence" : "désignation"}</span>
          </>
        ) : x.proposal ? (
          <>
            <span className="font-medium text-accent">Nouveau produit</span>
            <span className="block text-xs text-muted">
              {[x.proposal.family, `par ${x.proposal.unit}`].filter(Boolean).join(" · ")}
            </span>
          </>
        ) : (
          "—"
        )}
      </td>
      <td data-label="Ancien prix" className="num text-right">
        {x.oldPrice ? eur(x.oldPrice) : <span className="text-xs">Donnée manquante</span>}
      </td>
      <td data-label="Nouveau prix" className="num text-right font-medium">
        {x.proposal
          ? `${eur(x.proposal.priceHt)} / ${x.proposal.unit}`
          : x.newPrice
            ? `${eur(x.newPrice)}${x.unit ? ` / ${x.unit}` : ""}`
            : "—"}
      </td>
      <td data-label="TVA">
        {x.vat && (ok || x.proposal) ? (
          <ProduitLie x={x} vat={vat} lue={x.vat} onVat={onVat} vatOptions={vatOptions} />
        ) : (
          "—"
        )}
      </td>
      <td
        data-label="Variation"
        className={cn(
          "num text-right",
          x.status === "hausse_forte" && "font-semibold text-danger",
          x.status === "baisse" && "text-success",
        )}
      >
        {x.variation !== null ? (
          <>
            {x.status === "hausse_forte" && <AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />}
            {x.variation.startsWith("-") ? "−" + fr(x.variation.slice(1)) : "+" + fr(x.variation)} %
          </>
        ) : (
          "—"
        )}
      </td>
      <td data-label="État">
        {x.proposal ? <Badge tone="info">À créer</Badge> : <Badge tone={status.tone}>{status.label}</Badge>}
      </td>
    </tr>
  );
});
