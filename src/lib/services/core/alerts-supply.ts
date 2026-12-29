import { pluriel } from "@/lib/format/pluriel";
import { D, Money, fmtThreshold, formatEUR, formatUnitPrice, totalRiseImpact, type Figure } from "@/lib/finance";
import { listCreditRequests } from "@/lib/services/finance/credit-requests-lecture";
import { lateOrders } from "@/lib/services/purchasing/orders-lecture";
import { receptionGaps, RECEPTION_ALERT_DAYS } from "@/lib/services/purchasing/orders-controle";
import { incomingQuantities } from "@/lib/services/purchasing/supplier-usage";
import { orderNeed } from "@/lib/purchasing/order-need";
import { unitCount } from "@/lib/format/quantite";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { expiryAlerts, expiryKindLabel } from "@/lib/services/haccp/stock-expiry";
import { supplierGaps } from "@/lib/services/purchasing/supplier-control-ecarts";
import { hasOverstockThreshold, stockRotation } from "@/lib/services/purchasing/theoretical-stock";
import { priceRises } from "@/lib/services/purchasing/price-rises";
import { DEFAULT_TARGET_MARGIN_PCT, listRecipes } from "@/lib/services/purchasing/recipes-lecture";
import type { AlertItem, AlertScope } from "./alerts-common";
import { frDay, minusDays, pct, CREDIT_WAIT_ALERT_DAYS } from "./alerts-common";

/** Alertes achats et stock : hausses de prix, ruptures, péremption, surstock, commandes, marges des fiches. Code déplacé de alerts.ts (ARC-03, v0.621), une fonction par famille. */
export async function priceRiseAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx, estList } = a;
  const names = new Map((await estList()).map((r) => [r.e.id, r.e.name]));
  const { rows } = await priceRises(ctx, establishmentIds, today, dbx);
  const grouped = new Map<string, { row: (typeof rows)[number]; ests: string[]; impacts: Figure[] }>();
  for (const r of rows) {
    if (!r.alert || !r.measure.reference || !r.measure.current) continue;
    const m = r.measure;
    const key = [
      r.item.id,
      m.reference!.price,
      m.reference!.date,
      m.current!.price,
      m.current!.date,
      m.current!.source,
      r.thresholdPct,
      r.windowDays,
    ].join("|");
    const g = grouped.get(key) ?? { row: r, ests: [], impacts: [] };
    g.ests.push(names.get(r.establishmentId) ?? "Établissement");
    g.impacts.push(r.impact);
    grouped.set(key, g);
  }
  const day = (d: string) => (d ? d.split("-").reverse().join("/") : "date inconnue");
  for (const { row: r, ests, impacts } of grouped.values()) {
    const m = r.measure;
    // Même hausse dans plusieurs restaurants : la somme de leurs impacts, pas celui du premier de la liste (C03-150).
    const total = totalRiseImpact(impacts, today, r.impact.isDemo);
    const impact =
      total.value !== null
        ? `À volume constant : +${formatEUR(Money.of(total.value))} HT par an (estimation)`
        : "impact : Donnée manquante";
    out.push({
      kind: "prix",
      severity: "danger",
      title: `${r.item.name} : ${pct(m.pct!)}`,
      detail: `${ests.join(", ")} · ${formatUnitPrice(m.reference!.price)} → ${formatUnitPrice(m.current!.price)} HT / ${r.item.unit}, du ${day(m.reference!.date)} au ${day(m.current!.date)} (${m.current!.source === "catalogue" ? "mercuriale ou prix catalogue" : m.current!.source}, fenêtre ${r.windowDays} jours, seuil ${fmtThreshold(r.thresholdPct)} %) · ${impact}`,
      href: `/achats/prix/hausses#hausse-${r.item.id}`,
      date: m.current!.date,
    });
  }
}

export async function stockLevelAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx, estList } = a;
  const ests = (await estList()).filter((r) => establishmentIds.includes(r.e.id));
  for (const { e } of ests) {
    const low = (await stockLevels(ctx, e.id, { asOf: today }, dbx)).filter(
      (r) => r.status === "rupture" || r.status === "sous_minimum",
    );
    if (!low.length) continue;
    const incoming = await incomingQuantities(ctx, e.id, today, {}, dbx);
    for (const r of low) {
      const need = orderNeed(r.toOrder, incoming.get(r.item.id));
      const q = r.levelQuantity!.toDecimalPlaces(4).toString().replace(".", ",");
      out.push({
        kind: "stock",
        severity: r.status === "rupture" ? "danger" : "warning",
        title: `${r.item.name} : ${r.status === "rupture" ? "rupture" : "sous le minimum"}`,
        detail: `${e.name} · ${q} ${r.item.unit} en stock${r.levelSource === "theorique" ? " théorique (estimation ventes × fiches)" : ""}${r.minStock ? `, minimum ${r.minStock.toString().replace(".", ",")}` : ""}${need.incoming ? ` · ${unitCount(need.incoming, r.item.unit)} en livraison` : ""}${need.left?.gt(0) ? ` · à commander : ${unitCount(need.left, r.item.unit)}` : ""}`,
        href: `/stocks/produits/${r.item.id}?e=${e.id}`,
        date: null,
      });
    }
  }
}

export async function expiryStockAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx, estList } = a;
  const ests = (await estList()).filter((r) => establishmentIds.includes(r.e.id));
  for (const { e } of ests) {
    for (const x of await expiryAlerts(ctx, e.id, today, dbx)) {
      const kind = expiryKindLabel(x.lot.kind);
      const when =
        x.daysLeft < 0
          ? `${kind} dépassée depuis le ${frDay(x.lot.expiresOn)}`
          : x.daysLeft === 0
            ? `${kind} aujourd'hui`
            : `${kind} le ${frDay(x.lot.expiresOn)}`;
      const rest =
        x.remaining === null
          ? "reste inconnu"
          : `reste estimé ${x.remaining.toDecimalPlaces(4).toString().replace(".", ",")} ${x.item.unit}`;
      out.push({
        kind: "peremption",
        severity: x.daysLeft < 0 && x.lot.kind === "dlc" ? "danger" : "warning",
        title: `${x.item.name} : ${when}`,
        detail: `${e.name} · ${rest}${x.lot.lotNumber ? ` · lot ${x.lot.lotNumber}` : ""} · à vérifier sur l'étiquette`,
        href: `/stocks/dates-limites?e=${e.id}#lot-${x.lot.id}`,
        date: x.lot.expiresOn,
      });
    }
  }
}

export async function overstockAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx, estList } = a;
  const ests = (await estList()).filter((r) => establishmentIds.includes(r.e.id));
  for (const { e } of ests) {
    if (!(await hasOverstockThreshold(ctx, e.id, dbx))) continue;
    const rot = await stockRotation(ctx, e.id, today, dbx);
    if (!rot.alertable) continue;
    const fr = (d: { toString(): string }) => d.toString().replace(".", ",");
    for (const r of rot.rows) {
      if (r.threshold === null || (r.state !== "surstock" && r.state !== "dormant")) continue;
      const value = r.row.value ? ` · valeur immobilisée ${formatEUR(r.row.value)} HT` : "";
      out.push(
        r.state === "surstock"
          ? {
              kind: "surstock",
              severity: "warning",
              title: `${r.row.item.name} : surstock (${fr(r.days!)} jours de couverture)`,
              detail: `${e.name} · seuil ${r.threshold} jours, au rythme des ventes × fiches sur ${rot.days} jours (ventes importées jusqu'au ${rot.period.to.split("-").reverse().join("/")})${value} · estimation de gestion`,
              href: `/stocks/ecarts?e=${e.id}`, // AC-12 : page ouverte aux restaurants
              date: null,
            }
          : {
              kind: "surstock",
              severity: "warning",
              title: `${r.row.item.name} : stock dormant`,
              detail: `${e.name} · aucune consommation théorique sur ${rot.days} jours (seuil ${r.threshold} jours)${value} · estimation de gestion`,
              href: `/stocks/ecarts?e=${e.id}`, // AC-12 : page ouverte aux restaurants
              date: null,
            },
      );
    }
  }
}

export async function purchaseOrderAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx } = a;
  for (const o of await lateOrders(ctx, establishmentIds, dbx)) {
    out.push({
      kind: "commande",
      severity: o.daysLate > 2 ? "danger" : "warning",
      title: `Commande ${o.order.number ?? ""} ${o.supplierName ?? ""} en retard`.replace(/\s+/g, " ").trim(),
      // Audit 60 métiers A-34 (v0.556) : au-delà de 14 jours, la commande est sans doute livrée ou abandonnée : dire quoi faire.
      detail:
        o.daysLate > 14
          ? `${o.daysLate} jours de retard : réceptionnez-la si elle est arrivée, sinon annulez-la`
          : `Livraison prévue le ${o.order.expectedDate.split("-").reverse().join("/")} · ${pluriel(o.daysLate, "jour")} de retard`,
      href: `/achats/commandes/${o.order.id}`,
      date: o.order.expectedDate,
    });
  }
  // Écarts de réception (FIN-PURCH-007) : commandes reçues depuis RECEPTION_ALERT_DAYS jours au plus, hors tolérance, sans demande d'avoir active.
  for (const g of await receptionGaps(ctx, establishmentIds, minusDays(today, RECEPTION_ALERT_DAYS), dbx)) {
    out.push({
      kind: "reception",
      severity: "warning",
      title: `Écart de réception : commande ${g.order.number ?? ""} ${g.supplierName}`.replace(/\s+/g, " ").trim(),
      detail: `${g.establishmentName} · reçue le ${g.order.receivedDate!.split("-").reverse().join("/")} · ${g.lines.map((l) => l.label).join(", ")}${g.tolerancePct === null ? " · tolérance 0 %" : ` · tolérance ${fmtThreshold(g.tolerancePct)} %`}`,
      href: `/achats/commandes/${g.order.id}`,
      date: g.order.receivedDate,
    });
  }
  // Écarts fournisseur au détail près : bon de livraison lu sur photo, facture Pennylane rapprochée (prix et quantités).
  for (const g of await supplierGaps(ctx, establishmentIds, today, dbx)) {
    out.push({
      kind: "ecart_fournisseur",
      severity: g.overchargedHt.isZero() ? "warning" : "danger",
      title: `${g.source === "pennylane" ? "Facture Pennylane" : "Bon de livraison"} ${g.supplierName}${g.orderNumber ? ` (commande ${g.orderNumber})` : ""} : ${g.gapCount} écart${g.gapCount > 1 ? "s" : ""}`,
      detail: `${g.establishmentName} · ${g.summary}`,
      href: `/achats/commandes/${g.orderId}`,
      date: g.date,
    });
  }
  for (const c of await listCreditRequests(ctx, establishmentIds, { status: "sent" }, dbx)) {
    if (c.waitingDays === null || c.waitingDays < CREDIT_WAIT_ALERT_DAYS) continue;
    out.push({
      kind: "avoir",
      severity: "warning",
      title: `Demande d'avoir ${c.req.number} sans réponse`,
      detail: `${c.supplierName ?? "Fournisseur"} · envoyée il y a ${c.waitingDays} jours`,
      href: `/achats/avoirs/${c.req.id}`,
      date: null,
    });
  }
}

export async function recipeMarginAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, dbx } = a;
  for (const r of await listRecipes(ctx, {}, dbx)) {
    if (r.cost.cycle || r.cost.tooDeep) continue;
    if (r.cost.totalCost === null && r.lines.length) {
      out.push({
        kind: "fiche",
        severity: "warning",
        title: `${r.recipe.name} : coût incomplet`,
        detail: "Un ingrédient n'a aucun prix d'achat connu.",
        href: `/menus/${r.recipe.id}`,
        date: null,
      });
      continue;
    }
    if (r.cost.foodCostPct === null) continue;
    const target = new D(r.recipe.targetMarginPct ?? DEFAULT_TARGET_MARGIN_PCT);
    const margin = new D(100).minus(r.cost.foodCostPct);
    if (margin.lt(target))
      out.push({
        kind: "marge",
        severity: margin.lt(target.minus(10)) ? "danger" : "warning",
        title: `${r.recipe.name} : marge ${margin.toString().replace(".", ",")} %`,
        detail: `Objectif ${target.toString().replace(".", ",")} % · coût nourriture ${r.cost.foodCostPct.toString().replace(".", ",")} %`,
        href: `/menus/${r.recipe.id}`,
        date: null,
      });
  }
}
