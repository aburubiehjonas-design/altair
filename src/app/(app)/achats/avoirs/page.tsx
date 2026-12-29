import type { Metadata } from "next";
import { CreditTable, type CreditView } from "./credit-table";
import { LienIci } from "@/components/ui/lien-ici";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CREDIT_STATUS_LABELS, remainingOf, type CreditStatus } from "@/lib/services/finance/credit-requests-commun";
import { listCreditRequests, pendingTotal } from "@/lib/services/finance/credit-requests-lecture";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { Money, formatEUR } from "@/lib/finance";
import { Card, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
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
  const views: CreditView[] = rows.map(({ req: r, supplierName, establishmentName, orderNumber, waitingDays }) => {
    const left = remainingOf(r);
    return {
      id: r.id,
      number: r.number,
      establishment: scope.establishments.length > 1 ? establishmentName : null,
      date: day(r.requestDate),
      supplier: supplierName,
      order: orderNumber ?? "",
      asked: formatEUR(Money.of(r.totalHt)),
      received: r.creditedHt ? formatEUR(Money.of(r.creditedHt)) : "",
      remaining: left.isZero() ? "" : formatEUR(left),
      tone: creditTone[r.status as CreditStatus],
      status: CREDIT_STATUS_LABELS[r.status as CreditStatus],
      waiting:
        waitingDays !== null && waitingDays >= 7
          ? `${r.status === "partial" ? "reste attendu" : "sans réponse"} depuis ${waitingDays} jours`
          : null,
    };
  });
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Demandes d'avoir"
        description="Réclamez les produits manquants, abîmés ou mal facturés, puis notez chaque avoir reçu : la demande reste ouverte tant que tout n'est pas récupéré."
        actions={
          canManage && (
            <LienIci href="/achats/avoirs/nouvelle" className={buttonClass("primary", "sm") + " h-9"}>
              <Plus className="h-4 w-4" /> Nouvelle demande
            </LienIci>
          )
        }
      />
      <div className="mb-6 grid grid-cols-2 gap-3 max-sm:[&>*]:p-4 sm:gap-4">
        <Card>
          <p className="text-meta font-medium text-muted">Reste à récupérer</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">{formatEUR(pending)}</p>
          <p className="mt-2 text-xs text-muted">HT, demandé moins les avoirs déjà reçus</p>
        </Card>
        <Card>
          <p className="text-meta font-medium text-muted">Demandes en cours</p>
          <p className="num mt-2.5 text-h2 font-bold leading-none tracking-[-0.035em] text-fg">{all.length}</p>
          <p className="mt-2 text-xs text-muted">
            {toSend ? `dont ${toSend} à envoyer` : all.length ? "toutes envoyées" : "aucune pour l'instant"}
          </p>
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
        {!rows.length && (status || supplierId) ? (
          // C12-233 : un filtre qui ne trouve rien ne dit pas qu'aucune demande n'existe.
          <EmptyState title="Aucune demande ne correspond">
            <LienIci href={`/achats/avoirs?e=${scope.selection}`} className="text-accent underline underline-offset-2">
              Voir toutes les demandes
            </LienIci>
          </EmptyState>
        ) : !rows.length ? (
          <EmptyState title="Aucune demande d'avoir">
            {canManage &&
              "Créez une demande depuis une commande réceptionnée, une facture ou avec le bouton « Nouvelle demande »."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            {/* Tour 17 (v0.881) : au téléphone, une carte par demande (montants et statut étaient hors de l'écran, à droite). */}
            <CreditTable rows={views}>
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
            </CreditTable>
          </div>
        )}
      </Card>
    </>
  );
}
