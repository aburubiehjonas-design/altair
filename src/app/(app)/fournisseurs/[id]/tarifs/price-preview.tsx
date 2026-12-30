"use client";
import { useActionState, useMemo, useState } from "react";
import { applyPriceListAction, type ApplyState, type PreviewRow, type PriceImportState } from "./actions";
import { Alert, Button } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { ColumnCheck, MoreRows, PAGE, PriceSummary } from "./price-preview-parts";
import { applicable, PriceRow, type RowStatus } from "./price-row";
import { usePriceChoice } from "./use-price-choice";

/** Seuil à la française : « 20 », « 5,5 » (pas de décimale inutile). */
const pctLabel = (v: string) =>
  v
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "")
    .replace(".", ",");
const statusOf = (thresholdPct: string): Record<PreviewRow["status"], RowStatus> => ({
  hausse_forte: { label: `Hausse > ${pctLabel(thresholdPct)} %`, tone: "danger" },
  hausse: { label: "Hausse", tone: "warning" },
  baisse: { label: "Baisse", tone: "success" },
  identique: { label: "Inchangé", tone: "neutral" },
  nouveau: { label: "Premier prix", tone: "info" },
  non_reconnu: { label: "Produit non reconnu", tone: "neutral" },
  prix_illisible: { label: "Sans prix lisible", tone: "neutral" },
  doublon: { label: "Déjà lu plus haut", tone: "neutral" },
  sans_colis: { label: "Colis non renseigné", tone: "neutral" },
  unite_differente: { label: "Unité à vérifier", tone: "warning" },
});

const applyIdle: ApplyState = { status: "idle", message: null };

/** Aperçu du fichier : lignes à cocher, puis enregistrement. */
export function PricePreview({
  supplierId,
  baseSupplierId,
  state,
  thresholdPct,
}: {
  supplierId: string;
  baseSupplierId: string | null;
  state: Extract<PriceImportState, { status: "preview" }>;
  thresholdPct: string;
}) {
  const STATUS = useMemo(() => statusOf(thresholdPct), [thresholdPct]);
  const [shown, setShown] = useState(PAGE);
  // Les unités à vérifier et les fortes hausses d'abord : ce sont elles qu'il faut vérifier avant d'appliquer.
  const rows = useMemo(
    () => [
      ...state.rows.filter((x) => x.status === "unite_differente"),
      ...state.rows.filter((x) => x.status === "hausse_forte"),
      ...state.rows.filter((x) => x.status !== "hausse_forte" && x.status !== "unite_differente"),
    ],
    [state.rows],
  );
  const [r, a, p] = useActionState(sansCoupure(applyPriceListAction, { uneFois: true }), applyIdle);
  const aSubmit = useKeptSubmit(r, a);
  const choice = usePriceChoice(state);
  if (r.status === "success") return <Alert tone="success" title={r.message!}></Alert>;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <input type="hidden" name="supplierId" value={supplierId} />
      {baseSupplierId && <input type="hidden" name="baseSupplierId" value={baseSupplierId} />}
      <input type="hidden" name="fileName" value={state.fileName} />
      <input type="hidden" name="effectiveDate" value={state.effectiveDate} />
      <input type="hidden" name="lines" value={choice.payload} />
      <input type="hidden" name="basis" value={state.basis} />
      <input type="hidden" name="create" value={choice.createPayload} />
      {state.accounts.map((id) => (
        <input key={id} type="hidden" name="account" value={id} />
      ))}
      <PriceSummary state={state} t={pctLabel(thresholdPct)} onCheck={choice.checkAll} />
      <div className="@container overflow-x-auto rounded-xl border border-border px-3 lg:px-0">
        <table
          data-phone-cards
          className="@max-3xl:table-cartes w-full border-collapse text-sm [&_td]:border-t [&_td]:border-border/60 [&_td]:px-3 [&_td]:py-2.5 [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted"
        >
          <thead>
            <tr>
              <th className="w-8">
                <span className="sr-only">Appliquer</span>
              </th>
              <th>Ligne du fichier</th>
              <th>Produit ALTAIR</th>
              <th className="text-right">Ancien prix</th>
              <th className="text-right">Nouveau prix</th>
              <th>TVA</th>
              <th className="text-right">Variation</th>
              <th>État</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((x) => (
              <PriceRow
                key={x.line}
                row={x}
                status={STATUS[x.status]}
                checked={(applicable(x) ? choice.checked : choice.creating).has(x.line)}
                onToggle={applicable(x) ? choice.toggle : choice.toggleCreate}
                vat={choice.vats[x.line]}
                vatOptions={state.vatOptions}
                onVat={choice.chooseVat}
              />
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > shown && <MoreRows shown={shown} total={rows.length} setShown={setShown} />}
      <p className="text-xs text-muted">
        Produit non reconnu : renseignez sa référence fournisseur ou un nom identique sur la fiche produit, puis
        relancez l&apos;import. Les factures restent la référence pour la valeur du stock.
      </p>
      {state.priceColumns && <ColumnCheck columns={state.priceColumns} />}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={p || (!choice.prices && !choice.creations)} data-price-apply>
          {choice.creations
            ? `Enregistrer : ${choice.prices} prix et ${choice.creations} nouveau${choice.creations > 1 ? "x" : ""} produit${choice.creations > 1 ? "s" : ""}`
            : `Appliquer ${choice.prices} prix`}
        </Button>
        {!choice.prices && !choice.creations && (
          <p className="text-xs text-muted">Cochez au moins une ligne pour continuer.</p>
        )}
        {r.status === "error" && <Alert tone="danger" title={r.message!} />}
      </div>
    </form>
  );
}
