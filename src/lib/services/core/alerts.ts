/**
 * Centre d'alertes : calculé à la demande à partir des services existants (aucune donnée copiée).
 * Chaque section n'apparaît que si le rôle peut consulter les données correspondantes.
 */
import { D, Money, formatEUR } from "@/lib/finance";
import { hasPermission, type AccessContext, canReadResult } from "@/lib/auth/permissions";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { listEstablishments } from "@/lib/services/account/structure";

import { belowMinimumEmployees } from "@/lib/services/team/team-lecture";
import { hrComplianceAlerts } from "@/lib/services/compliance/compliance";
import { closedDaysPeriod } from "@/lib/web/scope";
import { getOperatingResult, ratioAlertPeriod } from "@/lib/services/steering/reporting";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { fmtPayrollHours } from "@/lib/finance";
import { treasuryAlerts } from "@/lib/services/finance/cash-position-alertes";
import {
  haccpAlerts,
  tasksMaintenanceAlerts,
  complianceRegisterAlerts,
  documentAlerts,
  reviewAlerts,
} from "./alerts-operations";
import {
  priceRiseAlerts,
  stockLevelAlerts,
  expiryStockAlerts,
  overstockAlerts,
  purchaseOrderAlerts,
  recipeMarginAlerts,
} from "./alerts-supply";
import { type AlertItem, type AlertScope } from "./alerts-common";

export { type AlertItem } from "./alerts-common";

async function lowPayAlerts({ ctx, establishmentIds, today, dbx }: AlertScope, out: AlertItem[]) {
  for (const x of await belowMinimumEmployees(ctx, establishmentIds, today, dbx))
    out.push({
      kind: "equipe",
      severity: "danger",
      title: `${x.name} : taux horaire sous le ${x.source === "smic" ? "SMIC" : x.source === "hcr" ? "minimum HCR" : x.source === "apprenti" ? "minimum d'un apprenti" : "minimum d'un contrat de professionnalisation"}`,
      detail: `${x.rate.replace(".", ",")} € brut de l'heure pour ${x.source === "smic" ? "un SMIC" : x.source === "hcr" ? `un minimum HCR (niveau ${x.level})` : x.source === "apprenti" ? `un minimum HCR d'apprenti (${x.level})` : `un minimum en contrat de professionnalisation (${x.level})`} à ${x.minimum.replace(".", ",")} € : à vérifier avec l'expert-comptable.`,
      href: `/equipe/${x.id}?onglet=contrats`,
      date: null,
    });
}

async function laborCostAlerts({ ctx, establishmentIds, today, dbx, estList }: AlertScope, out: AlertItem[]) {
  const thresholds = await laborAlertThresholds(ctx, establishmentIds, closedDaysPeriod(today).to, dbx);
  const names = thresholds.size ? new Map((await estList()).map((r) => [r.e.id, r.e.name])) : new Map<string, string>();
  for (const [id, t] of thresholds) {
    const period = await ratioAlertPeriod(ctx, id, today, dbx);
    if (!period) continue;
    const r = await getOperatingResult(ctx, [id], period, dbx);
    const ratio = r.laborCostRatio;
    if (
      ratio.value === null ||
      r.revenueHt.value === null ||
      ratio.reliability === "none" ||
      !new D(ratio.value).gt(t.pct)
    )
      continue;
    const fr = (v: string) => new D(v).toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",");
    const loaded = r.payrollLoaded.value;
    const day = (d: string) => d.split("-").reverse().join("/");
    const during = `du ${day(period.from)} au ${day(period.to)}`;
    const est = r.payrollMethod.detail.find((d) => d.establishmentId === id);
    // K-109 : montant et heures masqués quand ils révéleraient le salaire d'une seule personne (rôle sans « team.view »).
    const hidden = est?.confidential === true;
    const hours = hidden ? undefined : est?.hours;
    out.push({
      kind: "masse_salariale",
      severity: "warning",
      title: `${names.get(id) ?? "Établissement"} : masse salariale ${fr(ratio.value)} % du CA (seuil ${fr(t.pct)} %)`,
      detail: [
        hidden
          ? `Masse salariale chargée estimée ${during} : montant non communiqué (moins de deux salariés)`
          : loaded
            ? `Masse salariale chargée estimée ${formatEUR(Money.of(loaded))} HT ${during}`
            : "Charges « salaires et cotisations » saisies (pas de masse salariale estimée)",
        hours
          ? `heures : ${fmtPayrollHours(hours.validated + hours.clock)} validées ou pointées, ${fmtPayrollHours(hours.planning)} planifiées`
          : null,
        t.source === "budget" ? "seuil : objectif coût du personnel du budget" : "seuil : paramètre de masse salariale",
        "estimation, pas la paie",
      ]
        .filter(Boolean)
        .join(" · "),
      href: `/finance/resultat?e=${id}&from=${period.from}&to=${period.to}`,
      date: null,
    });
  }
}

export async function listAlerts(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<AlertItem[]> {
  const out: AlertItem[] = [];
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  // Liste des établissements lue une seule fois pour toute la page (TEC-005).
  let estCache: ReturnType<typeof listEstablishments> | null = null;
  const estList = () => (estCache ??= listEstablishments(ctx, dbx));
  const scope: AlertScope = { ctx, establishmentIds, today, dbx, can, estList };

  // HACCP : non-conformités des 7 derniers jours et relevés de température du jour non faits.
  if (can("haccp.view")) await haccpAlerts(scope, out);
  // Tâches en retard et maintenance (pannes en cours, entretiens dépassés).
  if (can("tasks.view") || can("maintenance.view")) await tasksMaintenanceAlerts(scope, out);
  // Registres de conformité (v0.162) : exercice incendie, contrôles réglementaires échus, attestations de vigilance manquantes.
  if (can("compliance.view")) await complianceRegisterAlerts(scope, out);
  // Documents : échéances dépassées ou dans le délai de rappel (assurances, contrôles, bail…).
  if (can("documents.view")) await documentAlerts(scope, out);
  // Réputation : avis négatifs (1-2 étoiles) sans réponse depuis plus de 2 jours ; avant ce délai, les avis à « alerte
  // immédiate » (règles de réponse, v0.90) sont signalés dès le jour même. Un même avis n'apparaît qu'une fois.
  if (can("reviews.view")) await reviewAlerts(scope, out);
  // Hausses de prix (FIN-PURCH-004) : par établissement, au seuil et sur la fenêtre réglés (défaut du cahier des charges :
  // plus de 5 % sur 90 jours). Factures, réceptions et mercuriales ; transferts exclus. Les alertes identiques (même produit,
  // mêmes P0 et P1, typiquement un prix catalogue commun) sont regroupées en une seule qui nomme les établissements.
  if (can("purchases.view") && establishmentIds.length) await priceRiseAlerts(scope, out);

  // Ruptures et produits sous le minimum, par établissement.
  if (can("stock.view")) await stockLevelAlerts(scope, out);

  // Péremption : lots à DLC ou DDM dépassée ou dans le préavis de l'établissement, dont il resterait du stock (estimation).
  if (can("stock.view")) await expiryStockAlerts(scope, out);

  // Surstock (FIN-STOCK-007) : jours de couverture au rythme des ventes × fiches au-delà du seuil réglé. Sans seuil, pas d'alerte ;
  // couverture des ventes < 80 % ou aucune vente importée depuis plus de SALES_STALE_DAYS jours : pas d'alerte (jours surestimés).
  if (can("stock.view")) await overstockAlerts(scope, out);

  if (can("purchases.view")) await purchaseOrderAlerts(scope, out);

  if (can("recipes.view")) await recipeMarginAlerts(scope, out);
  // Équipe : contrat en cours payé sous le SMIC ou sous le minimum HCR de son niveau.
  if (can("team.manage")) await lowPayAlerts(scope, out);
  // Conformité RH (ADR-095) : dates saisies dans les fiches (fin de validité du titre de travail, prochaine visite médicale) et DPAE
  // enregistrée ou non. Réservé à team.sensitive ; jamais transmis à l'assistant IA ; aucun délai légal affiché sans validation.
  if (can("team.view") && can("team.sensitive"))
    out.push(...(await hrComplianceAlerts(ctx, establishmentIds, today, dbx)));
  // Masse salariale / CA (FIN-PAYROLL-004) : jours clos et vendus du mois, par établissement, seuil paramétré ou objectif du budget.
  if (canReadResult(ctx)) await laborCostAlerts(scope, out);
  // Trésorerie (v0.144) : prévision Pennylane sous le seuil, factures en retard, TVA proche, synchronisation ancienne.
  if (can("bank.view")) {
    for (const a of await treasuryAlerts(ctx, establishmentIds, today, dbx))
      out.push({
        kind: "tresorerie",
        severity: a.severity,
        title: a.title,
        detail: a.detail,
        href: a.href,
        date: a.date,
      });
  }
  return out;
}
