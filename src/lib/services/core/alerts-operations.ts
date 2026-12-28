import { pluriel } from "@/lib/format/pluriel";
import { nonConformLink } from "@/lib/haccp/non-conform";
import { serviceDay } from "@/lib/haccp/service-time";
import { haccpDashboard } from "@/lib/services/haccp/haccp";
import { nonConformesATraiter } from "@/lib/services/haccp/haccp-a-traiter";
import { openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { routineStats } from "@/lib/services/haccp/haccp-routines";
import { traceStats } from "@/lib/services/haccp/haccp-trace";
import { taskStats } from "@/lib/services/steering/tasks";
import { maintenanceStats } from "@/lib/services/compliance/maintenance";
import { pendingQuotes } from "@/lib/services/compliance/maintenance-repairs";
import { dueDocuments } from "@/lib/services/finance/business-docs";
import { registersSummary } from "@/lib/services/compliance/registers";
import { adminCalendar } from "@/lib/services/finance/admin-calendar";
import { addDays as addDaysIso } from "@/lib/finance/recurrence";
import { docCategoryLabel, dueLabel, noticeLabel, noticeToSignal } from "@/lib/business-docs/rules";
import { immediateReviewAlerts, lateNegativeReviews } from "@/lib/services/marketing/reputation";
import { sourceLabel as reviewSourceLabel } from "@/lib/reputation/rules";
import { mapLimit } from "@/lib/db/concurrency";
import type { AlertItem, AlertScope } from "./alerts-common";

/** Alertes d'exploitation : HACCP, tâches et maintenance, registres, documents, avis clients. Code déplacé de alerts.ts (ARC-03, v0.621), une fonction par famille. */
export async function haccpAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, dbx } = a;
  const today = serviceDay(new Date());
  // Établissements traités 4 à la fois (TEC-005), l'ordre des alertes est conservé.
  const perEst = await mapLimit(dbx, await haccpDashboard(ctx, establishmentIds, new Date(), dbx), 4, async (h) => {
    const out: AlertItem[] = [];
    // Seulement ce qui reste à traiter : une non-conformité dont l'action corrective est close n'alerte plus (tour 169).
    const nc = await nonConformesATraiter(ctx, h.establishmentId, new Date(), dbx);
    const releves = nonConformLink(
      { temperatures: nc.temperatures, receptions: nc.receptions },
      h.establishmentId,
      today,
    );
    if (releves)
      out.push({
        kind: "haccp",
        severity: "danger",
        title: `${h.name} : ${pluriel(releves.total, "non-conformité")} HACCP à traiter`,
        detail: "Relevés hors plage ou livraisons non conformes des 7 derniers jours, pas encore clos.",
        href: releves.href,
        date: null,
      });
    const r = await routineStats(ctx, h.establishmentId, new Date(), dbx);
    const listes = nonConformLink({ checklists: nc.checklists, huiles: nc.huiles }, h.establishmentId, today);
    if (listes)
      out.push({
        kind: "haccp",
        severity: "danger",
        title: `${h.name} : ${pluriel(listes.total, "liste")} de contrôle avec « Non » ou huile non conforme`,
        detail: "Sur les 7 derniers jours, pas encore clos.",
        href: listes.href,
        date: null,
      });
    const t = await traceStats(ctx, h.establishmentId, new Date(), dbx);
    const plats = nonConformLink(
      { refroidissement: nc.refroidissement, produit: nc.produit },
      h.establishmentId,
      today,
    );
    if (plats)
      out.push({
        kind: "haccp",
        severity: "danger",
        title: `${h.name} : ${pluriel(plats.total, "température produit non conforme", "températures produit non conformes")}`,
        detail: "Refroidissement, remise en température ou contrôle à cœur, sur les 7 derniers jours, pas encore clos.",
        href: plats.href,
        date: null,
      });
    if (t.cooling.late > 0)
      out.push({
        kind: "haccp",
        severity: "danger",
        title: `${h.name} : ${pluriel(t.cooling.late, "refroidissement")} au-delà du délai`,
        detail: "Prendre la température : sous 10 °C ou action corrective.",
        href: `/haccp/refroidissement?e=${h.establishmentId}`,
        date: null,
      });
    else if (t.cooling.inProgress > 0)
      out.push({
        kind: "haccp",
        severity: "warning",
        title: `${h.name} : ${pluriel(t.cooling.inProgress, "refroidissement")} en cours`,
        detail: "Ajouter les mesures puis terminer.",
        href: `/haccp/refroidissement?e=${h.establishmentId}`,
        date: null,
      });
    if (t.productTemps.inProgress > 0)
      out.push({
        kind: "haccp",
        severity: "warning",
        title: `${h.name} : ${pluriel(t.productTemps.inProgress, "remise")} en température à terminer`,
        detail: "Prendre la température de fin.",
        href: `/haccp/temperatures-produit?e=${h.establishmentId}`,
        date: null,
      });
    if (r.checklists.lateToday.length)
      out.push({
        kind: "haccp",
        severity: "danger",
        title: `${h.name} : listes de contrôle en retard`,
        detail: r.checklists.lateToday.join(", "),
        href: `/haccp/checklists?e=${h.establishmentId}`,
        date: null,
      });
    else if (r.checklists.notDoneToday.length)
      out.push({
        kind: "haccp",
        severity: "warning",
        title: `${h.name} : listes de contrôle à faire aujourd'hui`,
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
        title: `${h.name} : ${pluriel(r.cleaning.dueToday, "poste")} de nettoyage à faire`,
        detail: "Selon la fréquence du plan de nettoyage.",
        href: `/haccp/nettoyage?e=${h.establishmentId}`,
        date: null,
      });
    if (r.open && h.today.missing.length)
      out.push({
        kind: "haccp",
        severity: "warning",
        title: `${h.name} : ${pluriel(h.today.expected - h.today.done, "relevé")} de température à faire aujourd'hui`,
        detail: h.today.missing.join(", "),
        href: `/haccp/releves?e=${h.establishmentId}`,
        date: null,
      });
    // Registre des actions correctives retiré de l'HACCP à la demande du porteur (v0.249) : plus d'alerte vers une page cachée.
    const opened = (await openedProductsWatch(ctx, h.establishmentId, new Date(), dbx)).filter(
      (o) => o.status !== "demain" && o.status !== "fermeture",
    );
    if (opened.length)
      out.push({
        kind: "haccp",
        severity: opened.some((o) => o.status === "depassee") ? "danger" : "warning",
        title: `${h.name} : ${pluriel(opened.length, "produit entamé ou préparation", "produits entamés ou préparations")} à DLC`,
        detail: `À vérifier et jeter s'ils sont encore en cuisine : ${opened.map((o) => o.productionName ?? o.productLabel).join(", ")}.`,
        href: `/haccp?e=${h.establishmentId}#entames`,
        date: null,
      });
    return out;
  });
  out.push(...perEst.flat());
}

export async function tasksMaintenanceAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, dbx, can, estList } = a;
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
            title: `${name} : ${pluriel(t.today.late, "tâche")} en retard`,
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
            title: `${name} : ${pluriel(m.blockingIssues, "panne bloquante")}`,
            detail: "Équipement à l'arrêt signalé par l'équipe.",
            href: `/administratif/pannes?e=${id}`,
            date: null,
          });
        else if (m.openIssues > 0)
          out.push({
            kind: "maintenance",
            severity: "warning",
            title: `${name} : ${pluriel(m.openIssues, "panne")} en cours`,
            detail: "Signalées par l'équipe, pas encore réparées.",
            href: `/administratif/pannes?e=${id}`,
            date: null,
          });
        if (m.overdue.length)
          out.push({
            kind: "maintenance",
            severity: "warning",
            title: `${name} : entretien en retard`,
            detail: m.overdue.join(", "),
            href: `/administratif/pannes?e=${id}`,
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
              href: pq.length === 1 ? `/maintenance/pannes/${pq[0]!.issueId}` : `/administratif/pannes?e=${id}`,
              date: null,
            });
        }
      }
      return out;
    },
  );
  out.push(...perEst.flat());
}

export async function complianceRegisterAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx, estList } = a;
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
        title: `${name} : ${pluriel(r.controlsLate.length, "contrôle réglementaire échu")}`,
        detail: r.controlsLate.join(", "),
        href: `/conformite/registres?e=${id}&r=controle`,
        date: null,
      });
    if (r.vigilanceMissing.length)
      out.push({
        kind: "registre",
        severity: "warning",
        title: `${name} : ${pluriel(r.vigilanceMissing.length, "attestation")} de vigilance à obtenir`,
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

export async function documentAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx } = a;
  for (const d of await dueDocuments(ctx, establishmentIds, today, dbx)) {
    if (d.due.state === "expired" || d.due.state === "soon")
      out.push({
        kind: "document",
        severity: d.due.state === "expired" ? "danger" : "warning",
        title: `${d.title} : ${dueLabel(d.due.state, d.due.days).toLowerCase()}`,
        detail: `${docCategoryLabel(d.category)}${d.party ? ` · ${d.party}` : ""} · ${d.establishment}`,
        href: `/administratif/documents?e=${d.establishmentId}&doc=${d.id}`,
        date: d.expiresOn,
      });
    // Préavis : date SAISIE dans le document (ALTAIR ne calcule aucun délai de préavis et ne sait pas s'il a été envoyé).
    if (noticeToSignal(d.notice.state, d.expiresOn, today))
      out.push({
        kind: "document_preavis",
        severity: "warning",
        title: `${d.title} : ${d.notice.state === "passed" ? "date de préavis passée" : noticeLabel(d.notice.state, d.notice.days).replace(/^P/, "p")}`,
        detail: `Date de préavis saisie dans le document ; vérifiez les clauses du contrat · ${docCategoryLabel(d.category)} · ${d.establishment}`,
        href: `/administratif/documents?e=${d.establishmentId}&doc=${d.id}`,
        date: d.noticeOn,
      });
  }
}

export async function reviewAlerts(a: AlertScope, out: AlertItem[]): Promise<void> {
  const { ctx, establishmentIds, today, dbx } = a;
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
      detail: `${reviewSourceLabel(r.source)} · reçu le ${r.reviewedOn.split("-").reverse().join("/")}${r.assigneeName ? ` · transmis à ${r.assigneeName}${r.assigneeGone ? ", qui n'a plus accès aux avis" : ""}` : ""}`,
      href: `/reputation/${r.id}`,
      date: r.reviewedOn,
    });
  }
}
