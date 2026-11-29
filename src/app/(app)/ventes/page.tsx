import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listImportBatches } from "@/lib/services/sales";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { SALES_TEMPLATE_HEADERS } from "@/lib/imports/sales-csv";
import { loadScope } from "../scope-data";
import { ImportForm } from "./import-form";
import { ActionForm } from "@/components/ui/action-form";
import { revertImportAction } from "./actions";

export const metadata: Metadata = { title: "Ventes" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function SalesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("sales.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const batches = await listImportBatches(s.ctx, scope.establishmentIds);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const canImport = hasPermission(s.ctx.role, "sales.import");
  return (
    <>
      <PageHeader eyebrow="ALTAIR Ventes" title="Import des ventes" description="Cashpad reste la caisse officielle : ALTAIR ne modifie jamais ses données fiscales. En attendant un accès API vérifié, les ventes sont importées par fichier." />
      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardTitle hint="Import tout-ou-rien : une seule ligne invalide bloque le fichier entier.">Nouvel import</CardTitle>
          {!scope.establishments.length ? (
            <EmptyState title="Aucun établissement accessible" />
          ) : canImport ? (
            <ImportForm establishments={scope.establishments} defaultEstablishment={scope.selection === "all" ? scope.establishments[0]!.id : scope.selection} />
          ) : (
            <Alert tone="info" title="Votre rôle permet la consultation mais pas l'import." />
          )}
        </Card>
        <Card>
          <CardTitle action={<a href="/ventes/modele" className={buttonClass("secondary", "sm")}>Télécharger le modèle</a>}>Format attendu (ALTAIR v1)</CardTitle>
          <p className="text-xs text-muted">Séparateur point-virgule, virgule ou tabulation. Décimales avec virgule ou point. Dates AAAA-MM-JJ ou JJ/MM/AAAA.</p>
          <ul className="mt-3 grid grid-cols-2 gap-1 text-xs">
            {SALES_TEMPLATE_HEADERS.map((h) => (
              <li key={h}><code className="text-fg">{h}</code> <span className="text-muted">{["date", "reference", "montant_ttc", "taux_tva"].includes(h) ? "obligatoire" : "optionnel"}</span></li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">Contrôles : TVA reconnue (20 / 10 / 5,5 / 2,1 / 0 %), cohérence HT/TTC à 1 centime, dates réelles et non futures, doublons dans le fichier, fichier déjà importé, ventes déjà présentes.</p>
          <p className="mt-2 text-xs text-warning">Le format d&apos;export natif Cashpad n&apos;a pas encore été analysé : un mappage dédié sera ajouté sur la base d&apos;un export réel.</p>
        </Card>
      </div>
      <Card className="mt-6">
        <CardTitle hint="50 derniers imports, horodatés et attribués.">Historique des imports</CardTitle>
        {batches.length === 0 ? <EmptyState title="Aucun import pour le moment" /> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Date</th><th>Établissement</th><th>Fichier</th><th>Période</th><th className="text-right">Lignes</th><th className="text-right">Total TTC</th><th>Par</th><th>État</th></tr></thead>
              <tbody>
                {batches.map(({ b, by }) => (
                  <tr key={b.id}>
                    <td className="num whitespace-nowrap">{b.createdAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}</td>
                    <td>{estName.get(b.establishmentId)}</td>
                    <td className="max-w-56 truncate" title={`SHA-256 ${b.fileSha256}`}>{b.fileName}</td>
                    <td className="num whitespace-nowrap">{day(b.periodFrom)} → {day(b.periodTo)}</td>
                    <td className="num text-right">{b.rowCount.toLocaleString("fr-FR")}</td>
                    <td className="num text-right">{formatEUR(Money.of(b.totalTtc))}</td>
                    <td>{by}</td>
                    <td className="min-w-48" data-batch={b.fileName}>
                      {b.status === "reverted" ? (
                        <span className="text-xs text-muted">Annulé le {b.revertedAt?.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}</span>
                      ) : canImport ? (
                        <details>
                          <summary className="cursor-pointer text-xs text-accent">Annuler l&apos;import</summary>
                          <ActionForm action={revertImportAction} hidden={{ id: b.id }} submit="Retirer ces ventes" pending="Annulation…" className="mt-2"
                            confirm={`Retirer les ${b.rowCount} ligne(s) de « ${b.fileName} » d'ALTAIR ? Cashpad n'est pas modifié ; le fichier pourra être réimporté.`}
                            buttonClass="inline-flex h-9 items-center rounded-lg border border-danger px-3 text-xs font-semibold text-danger">
                            <label htmlFor={`rv-${b.id}`} className="block text-xs text-muted">Motif (gardé au journal)</label>
                            <input id={`rv-${b.id}`} name="reason" required minLength={3} maxLength={300} placeholder="Ex. mauvais établissement" className="h-9 w-full rounded-lg border border-border bg-surface-2 px-2 text-sm" />
                          </ActionForm>
                        </details>
                      ) : <span className="text-xs text-success">Importé</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
