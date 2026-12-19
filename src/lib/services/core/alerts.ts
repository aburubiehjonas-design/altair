/**
 * Centre d'alertes : calculé à la demande à partir des services existants (aucune donnée copiée).
 * Chaque section n'apparaît que si le rôle peut consulter les données correspondantes.
 */
import { D, Money, fmtThreshold, formatEUR } from "@/lib/finance";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { listCreditRequests } from "@/lib/services/finance/credit-requests";
import { lateOrders, receptionGaps, RECEPTION_ALERT_DAYS } from "@/lib/services/purchasing/orders";
import { stockLevels } from "@/lib/services/purchasing/products";
import { expiryAlerts, expiryKindLabel } from "@/lib/services/haccp/stock-expiry";
import { supplierGaps } from "@/lib/services/purchasing/supplier-control";
import { hasOverstockThreshold, stockRotation } from "@/lib/services/purchasing/theoretical-stock";
import { priceRises } from "@/lib/services/purchasing/price-rises";
import { DEFAULT_TARGET_MARGIN_PCT, listRecipes } from "@/lib/services/purchasing/stock";
import { listEstablishments } from "@/lib/services/account/structure";
import { haccpDashboard } from "@/lib/services/haccp/haccp";
import { openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { routineStats } from "@/lib/services/haccp/haccp-routines";
import { traceStats } from "@/lib/services/haccp/haccp-trace";
import { taskStats } from "@/lib/services/steering/tasks";
import { maintenanceStats } from "@/lib/services/compliance/maintenance";
import { pendingQuotes } from "@/lib/services/compliance/maintenance-repairs";
import { dueDocuments, noticeToSignal } from "@/lib/services/finance/business-docs";
import { registersSummary } from "@/lib/services/compliance/registers";
import { adminCalendar } from "@/lib/services/finance/admin-calendar";
import { addDays as addDaysIso } from "@/lib/finance/recurrence";
import { docCategoryLabel, dueLabel, noticeLabel } from "@/lib/business-docs/rules";

export const CREDIT_WAIT_ALERT_DAYS = 7;

import { lateFeedbackCount } from "@/lib/services/core/feedback";
import { immediateReviewAlerts, lateNegativeReviews } from "@/lib/services/marketing/reputation";
import { sourceLabel as reviewSourceLabel } from "@/lib/reputation/rules";
import { RESPONSE_DAYS } from "@/lib/feedback/rules";
import { belowSmicEmployees } from "@/lib/services/team/team";
import { hrComplianceAlerts } from "@/lib/services/compliance/compliance";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { laborAlertThresholds } from "@/lib/services/team/payroll-cost";
import { fmtPayrollHours } from "@/lib/finance";
import { treasuryAlerts } from "@/lib/services/finance/cash-position";

export type AlertKind =
  | "equipe"
  | "haccp"
  | "tache"
  | "maintenance"
  | "prix"
  | "stock"
  | "commande"
  | "reception"
  | "avoir"
  | "marge"
  | "fiche"
  | "document"
  | "document_preavis"
  | "idee"
  | "avis"
  | "masse_salariale"
  | "surstock"
  | "conformite_rh"
  | "peremption"
  | "ecart_fournisseur"
  | "tresorerie"
  | "registre"
  | "echeance";
export interface AlertItem {
  kind: AlertKind;
  severity: "danger" | "warning";
  title: string;
  detail: string;
  href: string;
  date: string | null;
}

const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const frDay = (iso: string) => iso.split("-").reverse().join("/");
const pct = (d: D) => `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${d.abs().toString().replace(".", ",")} %`;

import { mapLimit } from "@/lib/db/concurrency";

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

  // HACCP : non-conformités des 7 derniers jours et relevés de température du jour non faits.
  if (can("haccp.view")) {
    // Établissements traités 4 à la fois (TEC-005), l'ordre des alertes est conservé.
    const perEst = await mapLimit(dbx, await haccpDashboard(ctx, establishmentIds, new Date(), dbx), 4, async (h) => {
      const out: AlertItem[] = [];
      if (h.nonConform7d > 0)
        out.push({
          kind: "haccp",
          severity: "danger",
          title: `${h.name} : ${h.nonConform7d} non-conformité(s) HACCP`,
          detail: "Relevés hors plage ou livraisons non conformes sur les 7 derniers jours.",
          href: `/haccp/temperatures?e=${h.establishmentId}&nc=1`,
          date: null,
        });
      const r = await routineStats(ctx, h.establishmentId, new Date(), dbx);
      if (r.nonConform7d > 0)
        out.push({
          kind: "haccp",
          severity: "danger",
          title: `${h.name} : ${r.nonConform7d} liste(s) de contrôle avec « Non » ou huile(s) non conforme(s)`,
          detail: "Sur les 7 derniers jours.",
          href: `/haccp?e=${h.establishmentId}`,
          date: null,
        });
      const t = await traceStats(ctx, h.establishmentId, new Date(), dbx);
      if (t.nonConform7d > 0)
        out.push({
          kind: "haccp",
          severity: "danger",
          title: `${h.name} : ${t.nonConform7d} température(s) produit non conforme(s)`,
          detail: "Refroidissement, remise en température ou contrôle à cœur, sur les 7 derniers jours.",
          href: `/haccp/temperatures-produit?e=${h.establishmentId}`,
          date: null,
        });
      if (t.cooling.late > 0)
        out.push({
          kind: "haccp",
          severity: "danger",
          title: `${h.name} : ${t.cooling.late} refroidissement(s) au-delà du délai`,
          detail: "Prendre la température : sous 10 °C ou action corrective.",
          href: `/haccp/refroidissement?e=${h.establishmentId}`,
          date: null,
        });
      else if (t.cooling.inProgress > 0)
        out.push({
          kind: "haccp",
          severity: "warning",
          title: `${h.name} : ${t.cooling.inProgress} refroidissement(s) en cours`,
          detail: "Ajouter les mesures puis terminer.",
          href: `/haccp/refroidissement?e=${h.establishmentId}`,
          date: null,
        });
      if (t.productTemps.inProgress > 0)
        out.push({
          kind: "haccp",
          severity: "warning",
          title: `${h.name} : ${t.productTemps.inProgress} remise(s) en température à terminer`,
          detail: "Prendre la température de fin.",
          href: `/haccp/temperatures-produit?e=${h.establishmentId}`,
          date: null,
        });
      if (r.checklists.lateToday.length)
        out.push({
          kind: "haccp",
          severity: "danger",
          title: `${h.name} : liste(s) de contrôle en retard`,
          detail: r.checklists.lateToday.join(", "),
          href: `/haccp/checklists?e=${h.establishmentId}`,
          date: null,
        });
      else if (r.checklists.notDoneToday.length)
        out.push({
          kind: "haccp",
          severity: "warning",
          title: `${h.name} : liste(s) de contrôle à faire aujourd'hui`,
          detail: r.checklists.notDoneToday.join(", "),
          href: `/haccp/checklists?e=${h.establishmentId}`,
          date: null,
        });
      if (r.cleaning.lateToday.length)
        out.push({
          kind: "haccp",
          severity: "danger",
          title: `${h.name} : nettoyage en retard`,
          detail: r.cleaning.lateToday.join(", "),
          href: `/haccp/nettoyage?e=${h.establishmentId}`,
          date: null,
        });
      else if (r.cleaning.dueToday > 0)
        out.push({
          kind: "haccp",
          severity: "warning",
          title: `${h.name} : ${r.cleaning.dueToday} poste(s) de nettoyage à faire`,
          detail: "Selon la fréquence du plan de nettoyage.",
          href: `/haccp/nettoyage?e=${h.establishmentId}`,
          date: null,
        });
      if (h.today.missing.length)
        out.push({
          kind: "haccp",
          severity: "warning",
          title: `${h.name} : ${h.today.expected - h.today.done} relevé(s) de température à faire aujourd'hui`,
          detail: h.today.missing.join(", "),
          href: `/haccp/releves?e=${h.establishmentId}`,
          date: null,
        });
      // Registre des actions correctives retiré de l'HACCP à la demande du porteur (v0.249) : plus d'alerte vers une page cachée.
      const opened = (await openedProductsWatch(ctx, h.establishmentId, new Date(), dbx)).filter(
        (o) => o.status !== "demain",
      );
      if (opened.length)
        out.push({
          kind: "haccp",
          severity: opened.some((o) => o.status === "depassee") ? "danger" : "warning",
          title: `${h.name} : ${opened.length} produit(s) entamé(s) ou préparation(s) à DLC`,
          detail: `À vérifier et jeter s'ils sont encore en cuisine : ${opened.map((o) => o.productionName ?? o.productLabel).join(", ")}.`,
          href: `/haccp?e=${h.establishmentId}#entames`,
          date: null,
        });
      return out;
    });
    out.push(...perEst.flat());
  }
  // Tâches en retard et maintenance (pannes en cours, entretiens dépassés).
  if (can("tasks.view") || can("maintenance.view")) {
    const perEst = await mapLimit(
      dbx,
      (await estList()).filter((r) => establishmentIds.includes(r.e.id)),
      4,
      async ({ e }) => {
        const out: AlertItem[] = [];
        const id = e.id,
          name = e.name;
        if (can("tasks.view")) {
          const t = await taskStats(ctx, id, new Date(), 7, dbx);
          if (t.today.late > 0)
            out.push({
              kind: "tache",
              severity: "warning",
              title: `${name} : ${t.today.late} tâche(s) en retard`,
              detail: t.today.lateTitles.join(", "),
              href: `/taches?e=${id}`,
              date: null,
            });
        }
        if (can("maintenance.view")) {
          const m = await maintenanceStats(ctx, id, new Date(), dbx);
          if (m.blockingIssues > 0)
            out.push({
              kind: "maintenance",
              severity: "danger",
              title: `${name} : ${m.blockingIssues} panne(s) bloquante(s)`,
              detail: "Équipement à l'arrêt signalé par l'équipe.",
              href: `/maintenance?e=${id}`,
              date: null,
            });
          else if (m.openIssues > 0)
            out.push({
              kind: "maintenance",
              severity: "warning",
              title: `${name} : ${m.openIssues} panne(s) en cours`,
              detail: "Signalées par l'équipe, pas encore réparées.",
              href: `/maintenance?e=${id}`,
              date: null,
            });
          if (m.overdue.length)
            out.push({
              kind: "maintenance",
              severity: "warning",
              title: `${name} : entretien en retard`,
              detail: m.overdue.join(", "),
              href: `/maintenance?e=${id}`,
              date: null,
            });
          if (can("maintenance.approve")) {
            const pq = await pendingQuotes(ctx, [id], dbx);
            if (pq.length)
              out.push({
                kind: "maintenance",
                severity: "warning",
                title: `${name} : ${pq.length} devis de réparation à valider`,
                detail: pq
                  .slice(0, 3)
                  .map((x) => `${x.equipmentName} (${x.repairer})`)
                  .join(", "),
                href: pq.length === 1 ? `/maintenance/pannes/${pq[0]!.issueId}` : `/maintenance?e=${id}`,
                date: null,
              });
          }
        }
        return out;
      },
    );
    out.push(...perEst.flat());
  }
  // Registres de conformité (v0.162) : exercice incendie, contrôles réglementaires échus, attestations de vigilance manquantes.
  if (can("compliance.view")) {
    const names = new Map((await estList()).map((r) => [r.e.id, r.e.name]));
    for (const [id, r] of await registersSummary(ctx, establishmentIds, today, dbx)) {
      const name = names.get(id) ?? "";
      if (r.fireDrill.state === "never")
        out.push({
          kind: "registre",
          severity: "warning",
          title: `${name} : aucun exercice d'évacuation consigné`,
          detail: "Exercice au moins tous les six mois (Code du travail, art. R4227-39, à valider).",
          href: `/conformite/registres?e=${id}&r=exercice_incendie`,
          date: null,
        });
      else if (r.fireDrill.state === "expired")
        out.push({
          kind: "registre",
          severity: "warning",
          title: `${name} : exercice d'évacuation à refaire`,
          detail: `Dernier exercice le ${r.fireDrill.lastOn?.split("-").reverse().join("/")}.`,
          href: `/conformite/registres?e=${id}&r=exercice_incendie`,
          date: null,
        });
      if (r.controlsLate.length)
        out.push({
          kind: "registre",
          severity: "danger",
          title: `${name} : ${r.controlsLate.length} contrôle(s) réglementaire(s) échu(s)`,
          detail: r.controlsLate.join(", "),
          href: `/conformite/registres?e=${id}&r=controle`,
          date: null,
        });
      if (r.vigilanceMissing.length)
        out.push({
          kind: "registre",
          severity: "warning",
          title: `${name} : ${r.vigilanceMissing.length} attestation(s) de vigilance à obtenir`,
          detail: r.vigilanceMissing.slice(0, 5).join(", "),
          href: `/conformite/registres?e=${id}&r=vigilance`,
          date: null,
        });
    }
    // Échéances fiscales et sociales des 7 prochains jours (règles à valider).
    const cal = await adminCalendar(ctx, today, 1, dbx);
    const limit = addDaysIso(today, 7);
    for (const d of cal.deadlines.filter((x) => x.date <= limit))
      out.push({
        kind: "echeance",
        severity: "warning",
        title: `${d.companyName} : ${d.title}`,
        detail: `${d.date.split("-").reverse().join("/")}${d.establishmentName ? ` · ${d.establishmentName}` : ""}`,
        href: "/conformite/calendrier",
        date: d.date,
      });
  }
  // Documents : échéances dépassées ou dans le délai de rappel (assurances, contrôles, bail…).
  if (can("documents.view")) {
    for (const d of await dueDocuments(ctx, establishmentIds, today, dbx)) {
      if (d.due.state === "expired" || d.due.state === "soon")
        out.push({
          kind: "document",
          severity: d.due.state === "expired" ? "danger" : "warning",
          title: `${d.title} : ${dueLabel(d.due.state, d.due.days).toLowerCase()}`,
          detail: `${docCategoryLabel(d.category)}${d.party ? ` · ${d.party}` : ""} · ${d.establishment}`,
          href: `/documents/${d.id}`,
          date: d.expiresOn,
        });
      // Préavis : date SAISIE dans le document (ALTAIR ne calcule aucun délai de préavis et ne sait pas s'il a été envoyé).
      if (noticeToSignal(d.notice.state, d.expiresOn, today))
        out.push({
          kind: "document_preavis",
          severity: "warning",
          title: `${d.title} : ${d.notice.state === "passed" ? "date de préavis passée" : noticeLabel(d.notice.state, d.notice.days).replace(/^P/, "p")}`,
          detail: `Date de préavis saisie dans le document ; vérifiez les clauses du contrat · ${docCategoryLabel(d.category)} · ${d.establishment}`,
          href: `/documents/${d.id}`,
          date: d.noticeOn,
        });
    }
  }
  // Réputation : avis négatifs (1-2 étoiles) sans réponse depuis plus de 2 jours ; avant ce délai, les avis à « alerte
  // immédiate » (règles de réponse, v0.90) sont signalés dès le jour même. Un même avis n'apparaît qu'une fois.
  if (can("reviews.view")) {
    for (const r of await immediateReviewAlerts(ctx, establishmentIds, today, dbx)) {
      out.push({
        kind: "avis",
        severity: "danger",
        title: `Avis ${r.rating} ★ sans réponse${r.author ? ` (${r.author})` : ""}`,
        detail: `${reviewSourceLabel(r.source)} · reçu le ${r.reviewedOn.split("-").reverse().join("/")} · alerte immédiate`,
        href: `/reputation/${r.id}`,
        date: r.reviewedOn,
      });
    }
    for (const r of await lateNegativeReviews(ctx, establishmentIds, today, dbx)) {
      out.push({
        kind: "avis",
        severity: r.rating === 1 ? "danger" : "warning",
        title: `Avis ${r.rating} ★ sans réponse${r.author ? ` (${r.author})` : ""}`,
        detail: `${reviewSourceLabel(r.source)} · reçu le ${r.reviewedOn.split("-").reverse().join("/")}${r.assigneeName ? ` · transmis à ${r.assigneeName}` : ""}`,
        href: `/reputation/${r.id}`,
        date: r.reviewedOn,
      });
    }
  }
  // Hausses de prix (FIN-PURCH-004) : par établissement, au seuil et sur la fenêtre réglés (défaut du cahier des charges :
  // plus de 5 % sur 90 jours). Factures, réceptions et mercuriales ; transferts exclus. Les alertes identiques (même produit,
  // mêmes P0 et P1, typiquement un prix catalogue commun) sont regroupées en une seule qui nomme les établissements.
  if (can("purchases.view") && establishmentIds.length) {
    const names = new Map((await estList()).map((r) => [r.e.id, r.e.name]));
    const { rows } = await priceRises(ctx, establishmentIds, today, dbx);
    const grouped = new Map<string, { row: (typeof rows)[number]; ests: string[] }>();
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
      const g = grouped.get(key) ?? { row: r, ests: [] };
      g.ests.push(names.get(r.establishmentId) ?? "Établissement");
      grouped.set(key, g);
    }
    const num = (v: string) => v.replace(/0+$/, "").replace(/\.$/, "").replace(".", ",");
    const day = (d: string) => (d ? d.split("-").reverse().join("/") : "date inconnue");
    for (const { row: r, ests } of grouped.values()) {
      const m = r.measure;
      const impact =
        r.impact.value !== null
          ? `À volume constant : +${formatEUR(Money.of(r.impact.value))} HT par an (estimation)`
          : "impact : Donnée manquante";
      out.push({
        kind: "prix",
        severity: "danger",
        title: `${r.item.name} : ${pct(m.pct!)}`,
        detail: `${ests.join(", ")} · ${num(m.reference!.price)} → ${num(m.current!.price)} € HT / ${r.item.unit}, du ${day(m.reference!.date)} au ${day(m.current!.date)} (${m.current!.source === "catalogue" ? "mercuriale ou prix catalogue" : m.current!.source}, fenêtre ${r.windowDays} jours, seuil ${fmtThreshold(r.thresholdPct)} %) · ${impact}`,
        href: `/achats/prix/hausses#hausse-${r.item.id}`,
        date: m.current!.date,
      });
    }
  }

  // Ruptures et produits sous le minimum, par établissement.
  if (can("stock.view")) {
    const ests = (await estList()).filter((r) => establishmentIds.includes(r.e.id));
    for (const { e } of ests) {
      for (const r of await stockLevels(ctx, e.id, { asOf: today }, dbx)) {
        if (r.status !== "rupture" && r.status !== "sous_minimum") continue;
        const q = r.levelQuantity!.toDecimalPlaces(4).toString().replace(".", ",");
        out.push({
          kind: "stock",
          severity: r.status === "rupture" ? "danger" : "warning",
          title: `${r.item.name} : ${r.status === "rupture" ? "rupture" : "sous le minimum"}`,
          detail: `${e.name} · ${q} ${r.item.unit} en stock${r.levelSource === "theorique" ? " théorique (estimation ventes × fiches)" : ""}${r.minStock ? `, minimum ${r.minStock.toString().replace(".", ",")}` : ""}${r.toOrder?.gt(0) ? ` · à commander : ${r.toOrder.toString().replace(".", ",")} ${r.item.unit}` : ""}`,
          href: `/stocks/produits/${r.item.id}?e=${e.id}`,
          date: null,
        });
      }
    }
  }

  // Péremption : lots à DLC ou DDM dépassée ou dans le préavis de l'établissement, dont il resterait du stock (estimation).
  if (can("stock.view")) {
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
            ? "stock du produit inconnu"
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

  // Surstock (FIN-STOCK-007) : jours de couverture au rythme des ventes × fiches au-delà du seuil réglé. Sans seuil, pas d'alerte ;
  // couverture des ventes < 80 % ou aucune vente importée depuis plus de SALES_STALE_DAYS jours : pas d'alerte (jours surestimés).
  if (can("stock.view")) {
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

  if (can("purchases.view")) {
    for (const o of await lateOrders(ctx, establishmentIds, dbx)) {
      out.push({
        kind: "commande",
        severity: o.daysLate > 2 ? "danger" : "warning",
        title: `Commande ${o.order.number ?? ""} ${o.supplierName ?? ""} en retard`.replace(/\s+/g, " ").trim(),
        // Audit 60 métiers A-34 (v0.556) : au-delà de 14 jours, la commande est sans doute livrée ou abandonnée : dire quoi faire.
        detail:
          o.daysLate > 14
            ? `${o.daysLate} jours de retard : réceptionnez-la si elle est arrivée, sinon annulez-la`
            : `Livraison prévue le ${o.order.expectedDate.split("-").reverse().join("/")} · ${o.daysLate} jour(s) de retard`,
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
        severity: g.impactHt.isNegative() || g.impactHt.isZero() ? "warning" : "danger",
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

  if (can("recipes.view")) {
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
  // Équipe : contrat en cours payé sous le SMIC horaire brut.
  if (can("team.manage")) {
    for (const x of await belowSmicEmployees(ctx, establishmentIds, today, dbx))
      out.push({
        kind: "equipe",
        severity: "danger",
        title: `${x.name} : taux horaire sous le SMIC`,
        detail: `${x.rate.replace(".", ",")} € brut de l'heure pour un SMIC à ${x.smic.replace(".", ",")} € : à vérifier avec l'expert-comptable.`,
        href: `/equipe/${x.id}?onglet=contrats`,
        date: null,
      });
  }
  // Conformité RH (ADR-095) : dates saisies dans les fiches (fin de validité du titre de travail, prochaine visite médicale) et DPAE
  // enregistrée ou non. Réservé à team.sensitive ; jamais transmis à l'assistant IA ; aucun délai légal affiché sans validation.
  if (can("team.view") && can("team.sensitive"))
    out.push(...(await hrComplianceAlerts(ctx, establishmentIds, today, dbx)));
  // Masse salariale / CA (FIN-PAYROLL-004) : mois en cours jusqu'à aujourd'hui, par établissement, seuil paramétré ou objectif du budget.
  if (can("finance.view")) {
    const thresholds = await laborAlertThresholds(ctx, establishmentIds, today, dbx);
    const names = thresholds.size
      ? new Map((await estList()).map((r) => [r.e.id, r.e.name]))
      : new Map<string, string>();
    for (const [id, t] of thresholds) {
      const from = `${today.slice(0, 7)}-01`;
      const r = await getOperatingResult(ctx, [id], { from, to: today }, dbx);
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
            ? `Masse salariale chargée estimée depuis le ${from.split("-").reverse().join("/")} : montant non communiqué (moins de deux salariés)`
            : loaded
              ? `Masse salariale chargée estimée ${formatEUR(Money.of(loaded))} HT depuis le ${from.split("-").reverse().join("/")}`
              : "Charges « salaires et cotisations » saisies (pas de masse salariale estimée)",
          hours
            ? `heures : ${fmtPayrollHours(hours.validated + hours.clock)} validées ou pointées, ${fmtPayrollHours(hours.planning)} planifiées`
            : null,
          t.source === "budget"
            ? "seuil : objectif coût du personnel du budget"
            : "seuil : paramètre de masse salariale",
          "estimation, pas la paie",
        ]
          .filter(Boolean)
          .join(" · "),
        href: `/finance/resultat?e=${id}&from=${from}&to=${today}`,
        date: null,
      });
    }
  }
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
  // Boîte à idées : retours sans réponse au-delà du délai promis.
  if (false && can("feedback.manage")) {
    // boîte à idées retirée du site (05/12/2026)
    const late = await lateFeedbackCount(ctx.organizationId, new Date(), dbx);
    if (late > 0)
      out.push({
        kind: "idee",
        severity: "warning",
        title: `${late} idée(s) ou problème(s) sans réponse depuis plus de ${RESPONSE_DAYS} jours`,
        detail: "L'équipe attend une première réponse.",
        href: "/idees/gestion",
        date: null,
      });
  }
  return out;
}
