/** Page Ventes : derniers imports, et leur annulation. */
import { PhoneTable } from "@/components/ui/phone-table";
import { listImportBatches } from "@/lib/services/finance/sales";
import { Money, formatEUR } from "@/lib/finance";
import { Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { revertImportAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

type Import = Awaited<ReturnType<typeof listImportBatches>>[number];

const day = (d: string) => d.split("-").reverse().join("/");

export function HistoriqueImports({
  batches,
  estName,
  canImport,
}: {
  batches: Import[];
  estName: Map<string, string>;
  canImport: boolean;
}) {
  return (
    <Card className="mt-6">
      <CardTitle hint="Les 50 derniers imports, avec leur date et leur auteur.">Historique des imports</CardTitle>
      {batches.length === 0 ? (
        <EmptyState title="Aucun import pour le moment">
          Chaque fichier de caisse importé apparaîtra ici, avec sa date et la personne qui l&apos;a envoyé.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <PhoneTable className={`${tableClass} [&_tbody_td]:px-2.5 [&_thead_th]:px-2.5 [&_th.text-right]:text-right`}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Établissement</th>
                <th>Fichier</th>
                <th>Format</th>
                <th>Période</th>
                <th className="text-right">Lignes</th>
                <th className="text-right">Total TTC</th>
                <th>Par</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>{batches.map((x) => ligneImport(x, estName, canImport))}</tbody>
          </PhoneTable>
        </div>
      )}
    </Card>
  );
}

/** Une ligne du tableau. Une fonction, pas un composant : `PhoneTable` lit directement ses lignes et ses cellules. */
function ligneImport({ b, by }: Import, estName: Map<string, string>, canImport: boolean) {
  return (
    <tr key={b.id}>
      <td className="num whitespace-nowrap">
        {b.createdAt.toLocaleString("fr-FR", {
          timeZone: "Europe/Paris",
          dateStyle: "short",
          timeStyle: "short",
        })}
      </td>
      <td>{estName.get(b.establishmentId)}</td>
      <td className="max-w-40 truncate" title={`SHA-256 ${b.fileSha256}`}>
        {b.fileName}
      </td>
      <td className="text-xs">
        {b.source === "cashpad"
          ? "Caisse Cashpad"
          : b.source === "csv_altair_v2"
            ? `Détaillé${b.paymentCount ? ` · ${pluriel(b.paymentCount.toLocaleString("fr-FR"), "paiement")}` : ""}`
            : "Simple"}
      </td>
      <td className="num whitespace-nowrap">
        {b.periodFrom === b.periodTo ? day(b.periodFrom) : `${day(b.periodFrom)} → ${day(b.periodTo)}`}
      </td>
      <td className="num text-right">{b.rowCount.toLocaleString("fr-FR")}</td>
      <td className="num text-right">{formatEUR(Money.of(b.totalTtc))}</td>
      <td>{by}</td>
      <td className="min-w-36" data-batch={b.fileName}>
        <EtatImport b={b} canImport={canImport} />
      </td>
    </tr>
  );
}

function EtatImport({ b, canImport }: { b: Import["b"]; canImport: boolean }) {
  return b.status === "reverted" ? (
    <span className="text-xs text-muted">
      Annulé le{" "}
      {b.revertedAt?.toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        dateStyle: "short",
        timeStyle: "short",
      })}
    </span>
  ) : canImport ? (
    <details>
      <summary className="cursor-pointer whitespace-nowrap text-xs font-medium text-accent">
        Annuler l&apos;import
      </summary>
      <ActionForm
        action={revertImportAction}
        hidden={{ id: b.id }}
        submit="Retirer ces ventes"
        pending="Annulation…"
        className="mt-2"
        confirm={`Retirer les ${pluriel(b.rowCount, "ligne")} de « ${b.fileName} » d'ALTAIR ? Cashpad n'est pas modifié ; le fichier pourra être réimporté.`}
        buttonClass="inline-flex h-10 items-center justify-center rounded-btn border border-danger/40 bg-surface px-3 text-xs font-semibold text-danger shadow-xs hover:border-danger hover:bg-danger/8"
      >
        <label htmlFor={`rv-${b.id}`} className="mb-1.5 block text-meta font-medium text-fg">
          Motif (gardé au journal)
        </label>
        <input
          id={`rv-${b.id}`}
          name="reason"
          required
          minLength={3}
          maxLength={300}
          placeholder="Ex. mauvais établissement"
          className="h-10 w-full min-w-44 rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs"
        />
      </ActionForm>
    </details>
  ) : (
    <span className="text-xs text-success">Importé</span>
  );
}
