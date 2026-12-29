import { requirePage } from "@/lib/auth/session";
import { orderMailboxes } from "@/lib/services/purchasing/purchases-fournisseurs";
import { hasPermission } from "@/lib/auth/permissions";
import { backorderLinks } from "@/lib/services/purchasing/orders-reception";
import { getOrder, orderCatalog, otherOrderableItems } from "@/lib/services/purchasing/orders-lecture";
import { orderEmailText } from "@/lib/services/purchasing/orders-envoi";
import { receptionControl } from "@/lib/services/purchasing/orders-controle";
import { type OrderStatus } from "@/lib/services/purchasing/orders-commun";
import { type D as Dec } from "@/lib/finance";
import { D } from "@/lib/finance";
import { orderVat } from "@/lib/purchasing/product-vat";
import { type CatalogRow, type OtherItem } from "../editeur-produits";
import { deliveryNoteControl, deliveryNotePages } from "@/lib/services/purchasing/supplier-control";
import { pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control-factures";
import { canOpenOrderGroup } from "@/lib/services/purchasing/order-groups";
import { creditRequestsFor } from "@/lib/services/finance/credit-requests-lecture";
import { orderMailStates } from "@/lib/services/purchasing/order-mail";
import { needsTransmission } from "@/lib/purchasing/order-mail-state";
import { frDate, priceHint } from "./order-format";

/** Données du bon de commande, lues une fois pour la page et ses sections (ARC-03, v0.621). Code déplacé de page.tsx. */
export async function loadOrderView(
  s: Awaited<ReturnType<typeof requirePage>>,
  id: string,
  ok: string | undefined,
  mailResult: string | undefined,
  haccpResult: string | undefined,
  data: NonNullable<Awaited<ReturnType<typeof getOrder>>>,
) {
  const { order: o, supplier, lines, invoice } = data;
  // TVA par taux d'après le taux de chaque produit (v0.290) ; un produit sans taux rend la TVA incomplète.
  const vat = orderVat(
    lines.map((l) => ({ lineHt: l.line.lineHt, vatRate: l.vatRate })),
    o.deliveryFeeHt,
  );
  const status = o.status as OrderStatus;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  // Composer un bon lit aussi le stock (C08-226). Sans ce droit, le brouillon se lit : ouvert dans l'éditeur, ses produits ne
  // s'affichaient pas et « Enregistrer » les effaçait (CMD-380).
  const canCompose = canManage && hasPermission(s.ctx, "stock.view");
  let catalog: CatalogRow[] = [],
    others: OtherItem[] = [];
  if (status === "draft" && canCompose) {
    const cat = await orderCatalog(s.ctx, id);
    catalog = cat.map((c) => ({
      itemId: c.itemId,
      name: c.name,
      unit: c.unit,
      netQuantity: c.netQuantity,
      netUnit: c.netUnit,
      family: c.family,
      supplierRef: c.supplierRef,
      packLabel: c.packLabel,
      packSize: c.packSize?.toString() ?? null,
      stock: c.stock?.toString() ?? null,
      incoming: c.incoming.toString(),
      status: c.status,
      price: c.price?.price ?? null,
      priceSource: c.price?.source ?? null,
      priceHint: priceHint(c.price, c.unit),
      suggested: c.suggested?.toString() ?? null,
    }));
    // Audit Achats 21/12 (4 tours) : ~900 produits « à ajouter » envoyés en lignes courtes (516 → ~200 Ko la page du
    // brouillon) ; la ligne complète est refaite dans le navigateur au moment d'ajouter (otherRow, order-forms).
    others = (
      await otherOrderableItems(
        s.ctx,
        catalog.map((c) => c.itemId),
        undefined,
        o.supplierId,
      )
    ).map((i): OtherItem => [
      i.id,
      i.name,
      i.unit,
      i.netQuantity,
      i.netUnit,
      i.packLabel,
      i.packSize,
      i.price,
      i.priceSource,
      i.priceSource === "offre" ? (i.priceDate ? frDate(i.priceDate) : "") : null,
    ]);
  }
  const boxes = orderMailboxes(supplier);
  const mail = boxes.length && o.number ? orderEmailText(data, s.org.name) : null;
  const mailto = mail && { to: boxes, ...mail };
  // Ce que le fournisseur a vraiment reçu (AC-01, AC-02) : « À transmettre » tant qu'aucun e-mail n'est parti.
  const mailState = (await orderMailStates(s.ctx, [o])).get(id) ?? null;
  const toTransmit = status === "sent" && needsTransmission(mailState);
  const requests = status === "received" ? await creditRequestsFor(s.ctx, { orderId: id }) : [];
  // Contrôle des quantités et des poids (FIN-PURCH-007) : commandé, reçu, facturé, écarts et tolérance.
  const control = status === "received" ? await receptionControl(s.ctx, id) : null;
  // Contrôle fournisseur au détail près : bon de livraison lu sur photo, facture Pennylane rapprochée.
  const supplierCheck = status === "sent" || status === "confirmed" || status === "received";
  const bl = supplierCheck ? await deliveryNoteControl(s.ctx, id) : null;
  const notePages = bl?.scan ? await deliveryNotePages(s.ctx, bl.scan) : [];
  const pl = status === "received" ? await pennylaneInvoiceControl(s.ctx, id) : null;
  const gapPct = (d: Dec | null) =>
    d === null ? "Donnée manquante" : `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${d.abs().toString().replace(".", ",")} %`;
  const links = await backorderLinks(s.ctx, id);
  /** Un gérant d'un seul établissement voit son bon, pas la commande groupée : le lien finissait en « Accès réservé ». */
  const groupOpen = !!o.groupId && (await canOpenOrderGroup(s.ctx, o.groupId));
  const receiving = (status === "sent" || status === "confirmed") && canManage;
  /** Alertes de gestion (TVA manquante…) : responsables seulement, pas le personnel ni les tablettes (A-09). */
  const manager = !s.tablet && hasPermission(s.ctx, "purchases.approve");
  const receivedRows = lines.map((l) => ({
    ...l,
    gap: l.line.receivedQuantity !== null && !new D(l.line.receivedQuantity).eq(l.line.quantity),
  }));
  return {
    s,
    id,
    ok,
    mailResult,
    haccpResult,
    data,
    vat,
    status,
    canManage,
    canCompose,
    catalog,
    others,
    boxes,
    mail,
    mailto,
    mailState,
    toTransmit,
    requests,
    control,
    supplierCheck,
    bl,
    notePages,
    pl,
    gapPct,
    links,
    receiving,
    groupOpen,
    manager,
    receivedRows,
    o,
    supplier,
    lines,
    invoice,
  };
}

export type OrderView = Awaited<ReturnType<typeof loadOrderView>>;
