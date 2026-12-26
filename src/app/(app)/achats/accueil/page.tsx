import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { draftsToFinish, orderCounts } from "@/lib/services/purchasing/orders-lecture";
import { ordersToTransmit } from "@/lib/services/purchasing/order-mail";
import { countOpenInventories } from "@/lib/services/purchasing/stock";
import { receptionsByDate } from "@/lib/services/purchasing/order-catalog";
import { supplierReferenceCounts } from "@/lib/services/purchasing/supplier-directory";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { loadScope } from "../../scope-data";
import { budgetBoard, pendingApprovals } from "@/lib/services/purchasing/purchase-budgets";
import { catalogPricedCount } from "@/lib/services/steering/home-setup";
import { AFaireMaintenant, AutresPages, AValider, Budgets, Demarrer, Tuiles } from "./accueil-blocs";
import { MAX_BUDGETS, autresPages, etapesDeDepart, gestesDuMoment, tuilesDuJour } from "./accueil-gestes";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Achats et stocks" };
const today = () =>
  dateFr({ weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" })
    .format(new Date())
    .replace(/^./, (c) => c.toUpperCase());

/**
 * Accueil du module Achats (v0.196), pensé pour la tablette et le téléphone : la dernière activité, puis une grande tuile par
 * geste du quotidien (commander, réceptionner, compter, déclarer une perte) avec son compteur, puis l'administration.
 */
export default async function PurchasingHome({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const canStock = hasPermission(s.ctx, "stock.view");
  const central = isCentralPurchasing(s.user);
  const [counts, rec, drafts, refs, sups, priced] = await Promise.all([
    orderCounts(s.ctx, scope.establishmentIds),
    receptionsByDate(s.ctx, scope.establishmentIds),
    canStock ? countOpenInventories(s.ctx, scope.establishmentIds) : 0,
    supplierReferenceCounts(s.ctx),
    listSuppliers(s.ctx),
    // Prix saisis sur la fiche produit (sans mercuriale) : l'étape « Leurs prix » est faite (audit nouveau membre, 21/12).
    catalogPricedCount(s.ctx),
  ]);
  // Budgets par poste et commandes à valider (v0.401).
  const canApprove = hasPermission(s.ctx, "purchases.approve");
  const [toApprove, boards, transmit, unfinished] = await Promise.all([
    pendingApprovals(s.ctx, scope.establishmentIds),
    Promise.all(scope.establishmentIds.slice(0, MAX_BUDGETS).map((e) => budgetBoard(s.ctx, e))),
    // Commandes validées qui ne sont pas parties chez le fournisseur (audit Achats AC-01, AC-02, v0.587).
    ordersToTransmit(s.ctx, scope.establishmentIds),
    // Brouillons avec au moins un produit (Jonas 19/12/2026) : un bon vide abandonné n'est plus compté.
    draftsToFinish(s.ctx, scope.establishmentIds),
  ]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const canOrder = hasPermission(s.ctx, "purchases.manage");
  // Lu dans les compteurs par statut : plus besoin de charger tout l'historique des commandes.
  const firstSent = counts.sent + counts.confirmed + counts.received + counts.cancelled > 0;
  const { days } = rec;
  const { now, left } = await gestesDuMoment({
    s,
    establishmentIds: scope.establishmentIds,
    estName,
    canOrder,
    transmit,
    days,
    unfinished,
    firstSent,
  });
  const withBudget = boards.filter((b) => b.anyBudget);
  const start = etapesDeDepart({ s, firstSent, sups, refs, priced });
  const tiles = tuilesDuJour({ s, canOrder, canStock, unfinished, days, drafts });
  const more = autresPages(central);
  return (
    <div className="space-y-6" data-purchasing-home>
      <header>
        <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] sm:text-2xl">Achats</h1>
        <p className="mt-1 text-sm text-muted">{today()}</p>
      </header>
      {start && <Demarrer start={start} />}
      {now.length > 0 && <AFaireMaintenant now={now} left={left} />}
      {toApprove.length > 0 && (
        <AValider toApprove={toApprove} canApprove={canApprove} several={scope.establishments.length > 1} />
      )}
      {withBudget.length > 0 && (
        <Budgets withBudget={withBudget} estName={estName} total={scope.establishmentIds.length} />
      )}
      <Tuiles tiles={tiles} />
      {/* Une colonne sur téléphone (AP-17, audit applis v0.571) : « Fournisseurs et prix » était coupé à 390 px. */}
      {more.length > 0 && <AutresPages more={more} />}
    </div>
  );
}
