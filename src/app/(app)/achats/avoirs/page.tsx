import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  CREDIT_STATUS_LABELS,
  listCreditRequests,
  pendingTotal,
  remainingOf,
  type CreditStatus,
} from "@/lib/services/finance/credit-requests";
import { listSuppliers } from "@/lib/services/purchasing/purchases";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { creditTone } from "./ui";
import { param } from "@/lib/web/params";

export const metadata: Metadata = { title: "Demandes d'avoir" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function CreditRequestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const status = param(sp.statut);
  const supplierId = typeof sp.fournisseur === "string" ? sp.fournisseur : "";
  const [rows, all, suppliers] = await Promise.all([
    listCreditRequests(s.ctx, scope.establishmentIds, {
      status: status || undefined,
      supplierId: supplierId || undefined,
    }),
    listCreditRequests(s.ctx, scope.establishmentIds, { status: "ouvertes" }),
    listSuppliers(s.ctx, { includeArchived: true, includeDeleted: true }),
  ]);
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const pending = pendingTotal(all);
  const toSend = all.filter((r) => r.req.status === "open").length;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Demandes d'avoir"
        description="Réclamez les produits manquants, abîmés ou mal facturés, puis notez chaque avoir reçu : la demande reste ouverte tant que tout n'est pas récupéré."
        actions={
          canManage && (
            <Link href="/achats/avoirs/nouvelle" className={buttonClass("primary", "sm") + " h-9"}>
              <Plus className="h-4 w-4" /> Nouvelle demande
            </Link>
          )
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Card>
          <p className="text-meta font-medium text-muted">Reste à récupérer</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">{formatEUR(pending)}</p>
          <p className="mt-2 text-xs text-muted">HT, demandé moins les avoirs déjà reçus</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Demandes en cours</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">{all.length}</p>
          <p className="mt-2 text-xs text-muted">{toSend ? `dont ${toSend} à envoyer` : "toutes envoyées"}</p>
        </Card>
      </div>
      <Card>
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Filtrer les demandes">
          {scope.establishments.length > 1 && (
            <div>
              <label htmlFor="a-e" className="mb-1.5 block text-meta font-medium text-fg">
                Établissement
              </label>
              <Select id="a-e" name="e" defaultValue={scope.selection} className="h-9 text-meta">
                <option value="all">Tous</option>
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <label htmlFor="a-s" className="mb-1.5 block text-meta font-medium text-fg">
              Statut
            </label>
            <Select id="a-s" name="statut" defaultValue={status} className="h-9 text-meta">
              <option value="">Tous les statuts</option>
              <option value="ouvertes">En cours</option>
              {Object.entries(CREDIT_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="a-f" className="mb-1.5 block text-meta font-medium text-fg">
              Fournisseur
            </label>
            <Select id="a-f" name="fournisseur" defaultValue={supplierId} className="h-9 text-meta">
              <option value="">Tous les fournisseurs</option>
              {suppliers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
          <button className={buttonClass("secondary", "sm") + " h-9"}>Filtrer</button>
        </form>
        {!rows.length ? (
          <EmptyState title="Aucune demande d'avoir">
            Créez une demande depuis une commande réceptionnée, une facture ou avec le bouton « Nouvelle demande ».
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            {/* Tour 17 (v0.881) : au téléphone, une carte par demande (montants et statut étaient hors de l'écran, à droite). */}
            <table
              className={`${tableClass} max-md:block max-md:w-full max-md:[&_tbody]:block max-md:[&_tbody_tr]:block max-md:[&_tbody_tr]:border-b max-md:[&_tbody_tr]:border-border max-md:[&_tbody_tr]:py-2 max-md:[&_td:empty]:hidden max-md:[&_td]:flex max-md:[&_td]:justify-between max-md:[&_td]:gap-3 max-md:[&_td]:border-0 max-md:[&_td]:py-0.5 max-md:[&_td[data-label]]:before:shrink-0 max-md:[&_td[data-label]]:before:text-muted max-md:[&_td[data-label]]:before:content-[attr(data-label)] max-md:[&_thead]:sr-only`}
            >
              <thead>
                <tr>
                  <th>N°</th>
                  <th>Date</th>
                  <th>Fournisseur</th>
                  <th>Commande</th>
                  <th className="text-right">Demandé HT</th>
                  <th className="text-right">Reçu HT</th>
                  <th className="text-right">Reste HT</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ req: r, supplierName, establishmentName, orderNumber, waitingDays }) => (
                  <tr key={r.id}>
                    <td>
                      {/* Audit Achats 21/12 (4 tours) : numéros sur une ligne (« DA- / 2026- / 0001 » sur tablette). */}
                      <Link
                        href={`/achats/avoirs/${r.id}`}
                        className="whitespace-nowrap font-medium text-accent hover:underline"
                      >
                        {r.number}
                      </Link>
                      {scope.establishments.length > 1 && <p className="text-xs text-muted">{establishmentName}</p>}
                    </td>
                    <td className="num" data-label="Date">
                      {day(r.requestDate)}
                    </td>
                    {/* Tour 13 (v0.865) : nom de fournisseur très long sur 2 lignes au plus (9 lignes et hors de l'écran avant). */}
                    <td title={supplierName} data-label="Fournisseur">
                      <span className="line-clamp-2 min-w-32 break-words max-md:text-right">{supplierName}</span>
                    </td>
                    <td className="whitespace-nowrap text-muted" data-label="Commande">
                      {orderNumber ?? ""}
                    </td>
                    <td className="num text-right" data-label="Demandé HT">
                      {formatEUR(Money.of(r.totalHt))}
                    </td>
                    <td className="num text-right" data-label="Reçu HT">
                      {r.creditedHt ? formatEUR(Money.of(r.creditedHt)) : ""}
                    </td>
                    <td className="num text-right" data-label="Reste HT">
                      {remainingOf(r).isZero() ? "" : formatEUR(remainingOf(r))}
                    </td>
                    <td data-label="Statut" className="max-md:flex-wrap">
                      <Badge tone={creditTone[r.status as CreditStatus]}>
                        {CREDIT_STATUS_LABELS[r.status as CreditStatus]}
                      </Badge>
                      {waitingDays !== null && waitingDays >= 7 && (
                        <p className="mt-0.5 text-xs text-warning">sans réponse depuis {waitingDays} jours</p>
                      )}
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
