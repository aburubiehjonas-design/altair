"use client";
import Link from "next/link";
import { checkFileSize } from "@/lib/web/file-size";
import { useActionState } from "react";
import { importSalesAction, type ImportState, type MappingStep } from "./actions";
import { MAPPING_TARGETS, VAT_RATES } from "@/lib/imports/sales-mapping-targets";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { Money, formatEUR } from "@/lib/finance/money";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { MESSAGE_COUPURE, sansCoupure } from "@/lib/web/coupure-reseau";

/** Envoi coupé ou refusé avant de partir : le message s'affiche, les colonnes déjà associées restent à l'écran (C07-083). */
const importer = async (p: ImportState, f: FormData): Promise<ImportState> => {
  let recu: ImportState | null = null;
  const r = await sansCoupure(async (s: FormState, d: FormData) => {
    recu = await importSalesAction(p, d);
    return s;
  })({ status: "idle", message: null }, f);
  if (recu) return recu;
  const vide = { message: r.message ?? MESSAGE_COUPURE, errors: [], warnings: [] };
  return p.status === "mapping"
    ? { ...vide, status: "mapping", mapping: p.mapping, coupe: true }
    : { ...vide, status: "error" };
};

const SHOWN_WARNINGS = 10;
/** Les avertissements au-delà des 10 affichés sont comptés, jamais cachés (C19-123). */
const MoreWarnings = ({ count }: { count: number }) =>
  count > SHOWN_WARNINGS ? (
    <li>et {pluriel(count - SHOWN_WARNINGS, "autre avertissement", "autres avertissements")}.</li>
  ) : null;

export function ImportForm({
  establishments,
  defaultEstablishment,
}: {
  establishments: { id: string; name: string }[];
  defaultEstablishment: string;
}) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importer, { status: "idle" });
  const actionSubmit = useKeptSubmit(state, action);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.5fr_1fr]">
        <div>
          <Label htmlFor="establishmentId" required>
            Établissement
          </Label>
          <Select id="establishmentId" name="establishmentId" defaultValue={defaultEstablishment} required>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="file" required>
            Fichier Excel ou CSV (5 Mo max.)
          </Label>
          <Input
            id="file"
            name="file"
            type="file"
            accept=".xlsx,.csv,text/csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            required
            onChange={(e) => checkFileSize(e.currentTarget)}
            className="cursor-pointer border-dashed border-border-strong py-1.5 text-meta text-muted hover:border-accent file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-fg"
          />
        </div>
        <div>
          <Label htmlFor="format">Format du fichier</Label>
          <Select id="format" name="format" defaultValue="auto">
            <option value="auto">Détection automatique</option>
            <option value="v1">ALTAIR v1 (simple)</option>
            <option value="v2">ALTAIR v2 (enrichi)</option>
          </Select>
        </div>
      </div>
      {state.status === "mapping" && <MappingFields step={state.mapping} />}
      <Button type="submit" disabled={pending}>
        {pending
          ? "Vérification et import…"
          : state.status === "mapping"
            ? "Convertir et importer"
            : "Vérifier et importer"}
      </Button>
      <div aria-live="polite">
        {state.status === "success" && (
          <Alert
            tone="success"
            title={`${pluriel(state.rows, "ligne importée")} depuis ${state.fileName}${state.profile ? ` avec le profil « ${state.profile} »` : state.format === "v2" ? ` (format v2, ${pluriel(state.payments, "paiement")})` : ""}`}
          >
            Total TTC {formatEUR(Money.of(state.totals.ttc))} · HT {formatEUR(Money.of(state.totals.ht))} · TVA{" "}
            {formatEUR(Money.of(state.totals.vat))}. Statut : donnée réelle non validée.
            {state.warnings.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-xs">
                {state.warnings.slice(0, SHOWN_WARNINGS).map((w, i) => (
                  <li key={i}>
                    {w.line > 0 ? `Ligne ${w.line}` : "Fichier"} : {w.message}
                  </li>
                ))}
                <MoreWarnings count={state.warnings.length} />
              </ul>
            )}
          </Alert>
        )}
        {state.status === "history" && (
          <Alert tone="success" title={`Historique mis à jour depuis ${state.fileName}`}>
            <p data-history-import>{state.message}</p>
            <Link href={`/ventes/historique?e=${state.establishmentId}`} className="mt-1 inline-block font-semibold">
              Voir l'historique mensuel
            </Link>
          </Alert>
        )}
        {state.status === "mapping" && (state.errors.length > 0 || state.coupe) && (
          <Alert tone="danger" title={state.message}>
            <ul className="mt-2 max-h-64 list-disc overflow-auto pl-5 text-xs" data-testid="import-errors">
              {state.errors.map((e, i) => (
                <li key={i}>
                  {e.line > 0 ? `Ligne ${e.line}` : "Fichier"}
                  {e.column ? ` (${e.column})` : ""} : {e.message}
                </li>
              ))}
            </ul>
          </Alert>
        )}
        {state.status === "error" && (
          <Alert tone="danger" title={state.message}>
            {state.errors.length > 0 && (
              <ul className="mt-2 max-h-64 list-disc overflow-auto pl-5 text-xs" data-testid="import-errors">
                {state.errors.map((e, i) => (
                  <li key={i}>
                    {e.line > 0 ? `Ligne ${e.line}` : "Fichier"}
                    {e.column ? ` (${e.column})` : ""} : {e.message}
                  </li>
                ))}
              </ul>
            )}
            {state.warnings.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-xs" data-testid="import-warnings">
                {state.warnings.slice(0, SHOWN_WARNINGS).map((w, i) => (
                  <li key={i}>
                    Avertissement {w.line > 0 ? `ligne ${w.line}` : "fichier"}
                    {w.column ? ` (${w.column})` : ""} : {w.message}
                  </li>
                ))}
                <MoreWarnings count={state.warnings.length} />
              </ul>
            )}
          </Alert>
        )}
      </div>
    </form>
  );
}

/** Étape d'association des colonnes d'un export de caisse inconnu (une seule fois par format, ensuite automatique). */
function MappingFields({ step }: { step: MappingStep }) {
  const sel = "h-10 w-full rounded-btn border border-border px-3 text-meta text-fg";
  return (
    <fieldset className="space-y-4 rounded-2xl border border-accent/40 p-4" data-testid="mapping-step">
      <legend className="px-1.5 text-body font-semibold text-fg">Associer les colonnes de « {step.fileName} »</legend>
      <p className="text-xs text-muted">
        ALTAIR a proposé une association d&apos;après les noms de colonnes : vérifiez-la. Gardez le même fichier
        sélectionné. Une colonne laissée sur « Non fournie » reste « Donnée manquante » (jamais 0).
      </p>
      <input type="hidden" name="mapped" value="1" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {MAPPING_TARGETS.map((t) => (
          <div key={t.key}>
            <label htmlFor={`map_${t.key}`} className="mb-1.5 block text-meta font-medium text-fg">
              {t.label}
              {t.hint && <span className="block text-xs font-normal text-muted">{t.hint}</span>}
            </label>
            <select
              id={`map_${t.key}`}
              name={`map_${t.key}`}
              defaultValue={step.suggestion.columns[t.key] ?? ""}
              className={sel}
            >
              <option value="">Non fournie</option>
              {step.headers.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="montant_mode" className="mb-1.5 block text-meta font-medium text-fg">
            Le montant est…
          </label>
          <select id="montant_mode" name="montant_mode" defaultValue={step.suggestion.amountMode} className={sel}>
            <option value="line_total">le total de la ligne</option>
            <option value="unit_price">le prix unitaire (× quantité)</option>
          </select>
        </div>
        <div>
          <label htmlFor="tva_unique" className="mb-1.5 block text-meta font-medium text-fg">
            Sans colonne TVA : taux unique
          </label>
          <select id="tva_unique" name="tva_unique" defaultValue={step.suggestion.fixedVatRate ?? ""} className={sel}>
            <option value="">Aucun (colonne TVA obligatoire)</option>
            {VAT_RATES.map((r) => (
              <option key={r} value={r}>
                {r.replace(".", ",")} %
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="profile_name" className="mb-1.5 block text-meta font-medium text-fg">
            Nom du profil
          </label>
          <input id="profile_name" name="profile_name" maxLength={80} defaultValue="Export de caisse" className={sel} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="remember" defaultChecked /> Mémoriser pour importer automatiquement les prochains
        fichiers de ce format
      </label>
      {step.sample.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-accent">
            Aperçu des premières lignes ({pluriel(step.rowCount, "ligne")})
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="text-xs">
              <thead>
                <tr>
                  {step.headers.map((h) => (
                    <th key={h} className="px-2 text-left">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {step.sample.map((r, i) => (
                  <tr key={i}>
                    {r.map((c, j) => (
                      <td key={j} className="px-2">
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </fieldset>
  );
}
