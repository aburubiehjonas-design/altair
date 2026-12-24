import { PhoneTable } from "@/components/ui/phone-table";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listTransfers } from "@/lib/services/purchasing/stock-transfers";
import { Money, formatEUR } from "@/lib/finance";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Transferts de stock" };
const day = (d: string) => d.split("-").reverse().join("/");

export default async function TransfersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // La garde du layout ne suffit pas : Next.js rend la page en parallèle et enverrait ses données avant la redirection.
  await requireCentralPurchasingPage();
  const s = await requirePage("stock.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const rows = await listTransfers(s.ctx, scope.establishmentIds, scope.period);
  const canManage = hasPermission(s.ctx, "stock.manage") && scope.establishments.length > 1;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Stocks"
        title="Transferts entre établissements"
        description="Marchandise envoyée d'un établissement à un autre : elle sort du stock de l'un et entre dans celui de l'autre, valorisée au coût de sortie selon la méthode de l'organisation. Un transfert n'est ni un achat ni une perte : la somme sur l'organisation est nulle."
        actions={
          <div className="flex flex-wrap items-end gap-3">
            <ScopeFilter
              action="/stocks/transferts"
              establishments={scope.establishments}
              selected={scope.selection}
              from={scope.period.from}
              to={scope.period.to}
            />
            {canManage && (
              <Link
                href="/stocks/transferts/nouveau"
                className={buttonClass("primary", "sm") + " h-10 shrink-0 whitespace-nowrap px-4"}
              >
                <Plus className="h-4 w-4" /> Nouveau transfert
              </Link>
            )}
          </div>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <Card>
        <CardTitle hint={`${pluriel(rows.length, "transfert")} sur la période`}>Transferts</CardTitle>
        {!rows.length ? (
          <EmptyState title="Aucun transfert sur la période">
            {scope.establishments.length > 1
              ? "Un transfert se crée depuis « Nouveau transfert »."
              : "Les transferts demandent au moins deux établissements accessibles."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={`${tableClass} [&_th.text-right]:text-right`}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Numéro</th>
                  <th>De → vers</th>
                  <th className="text-right">Produits</th>
                  <th className="text-right">Valeur HT</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.transfer.id} className={r.transfer.cancelledAt ? "opacity-60" : undefined}>
                    <td className="num font-medium">{day(r.transfer.transferDate)}</td>
                    <td>
                      <Link href={`/stocks/transferts/${r.transfer.id}`} className="font-medium hover:text-accent">
                        {r.transfer.number}
                      </Link>
                    </td>
                    <td>
                      {r.fromName} → {r.toName}
                    </td>
                    <td className="num text-right">{r.lines}</td>
                    <td className="num text-right">{formatEUR(Money.of(r.transfer.totalValue))}</td>
                    <td>{r.transfer.cancelledAt ? <Badge>annulé</Badge> : <Badge tone="success">actif</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        )}
      </Card>
    </>
  );
}
