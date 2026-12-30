import { cpCounted } from "@/lib/team/leave";
import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { payrollMonth } from "@/lib/services/team/payroll";
import { daysOf } from "@/lib/team/day-rate";
import { contractKindLabel } from "@/lib/team/hr";
import { decimalHours } from "@/lib/team/payroll";
import { csvCell as cell, fileSlug } from "@/lib/web/csv";
import { requireEstablishment } from "@/lib/services/core/scope";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { absencesText, holidaysText } from "@/lib/services/finance/month-close-ligne";
import { requestIp } from "@/lib/web/request-ip";

/** Export CSV des éléments variables de paie du mois (une ligne par salarié). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "clock.manage")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const est = sp.get("e") ?? "",
    month = sp.get("m") ?? "";
  let p: Awaited<ReturnType<typeof payrollMonth>>;
  try {
    p = await payrollMonth(s.ctx, est, month);
  } catch (e) {
    // Un refus attendu seulement : une panne de base remonte au lieu de passer pour un manque de droits.
    if (!(e instanceof DomainError)) throw e;
    return new Response("Accès refusé ou mois invalide", { status: 403 });
  }
  const kinds = p.absenceKinds;
  const head = [
    "Salarié",
    "Équipe",
    "Contrat",
    "Heures hebdo contrat",
    "Heures travaillées",
    "Heures prévues au planning",
    "Heures complémentaires",
    // RHP-01 (v0.596) : au-delà de la durée du contrat seulement ; la part du contrat est dans la dernière colonne.
    "Heures sup au-delà du contrat +10 %",
    "Heures sup au-delà du contrat +20 %",
    "Heures sup au-delà du contrat +50 %",
    "Repas pris sur place",
    ...kinds.map((k) => `${k.label} (jours)`),
    "Absences injustifiées",
    "Jours validés",
    "Jours pointés",
    "Jours d'après le planning",
    "Pointages à valider",
    // Colonnes ajoutées en v0.187, en fin de fichier pour ne pas décaler un import existant chez le cabinet de paie.
    "Dont complémentaires +10 %",
    "Dont complémentaires +25 %",
    "Heures validées ou pointées des mêmes semaines dans les autres établissements de la société",
    "Heures seulement planifiées dans les autres établissements (non comptées dans le seuil)",
    // v0.542 (RH-02) : heures sup converties en repos (réglage des congés), absentes des colonnes Sup. payées.
    "Heures sup converties en repos (non payées)",
    // v0.565 (audit ChatGPT PEO-09) : repos équivalent majoré, à créditer au compteur du salarié.
    "Repos équivalent à créditer (heures majorées)",
    // v0.596 (RHP-01) : heures majorées prévues au contrat (39 h : 36e à 39e heure), déjà payées dans le salaire mensuel.
    "Heures majorées prévues au contrat (déjà dans le salaire mensuel)",
    // Audit 360° (C02-001) : congés payés comptés dans le seuil des heures sup (Cass. soc. 10/09/2025, n° 23-14.455).
    "Congés payés comptés dans le seuil des heures sup (heures, non travaillées)",
    // C02-255 : la colonne « Congé payé (jours) » compte les jours posés, dimanche compris.
    `Congés payés décomptés du solde (jours ${p.cpUnit === "ouvres" ? "ouvrés" : "ouvrables"})`,
    "Jours travaillés (forfait en jours)",
    // Tour 174 : déjà dans l'Excel de Fin de mois, elles manquaient au cabinet qui importe ce fichier-ci.
    "Heures de nuit (22 h - 7 h)",
    "Jours fériés travaillés",
    "Absences (dates)",
  ];
  const rows = p.rows.map((r) =>
    [
      cell(r.employee.name),
      cell(r.employee.team),
      cell(r.contract ? contractKindLabel(r.contract.kind) : ""),
      r.contract?.inDays ? "forfait jours" : (r.contract?.weeklyHours?.replace(".", ",") ?? ""),
      decimalHours(r.workedMin),
      decimalHours(r.plannedMin),
      decimalHours(r.split.complementary),
      decimalHours(r.split.ot10 - r.contractOt.ot10),
      decimalHours(r.split.ot20 - r.contractOt.ot20),
      decimalHours(r.split.ot50 - r.contractOt.ot50),
      String(r.meals),
      ...kinds.map((k) => String(r.absences[k.code] ?? 0).replace(".", ",")),
      String(r.noShows),
      String(r.days.validated),
      String(r.days.clock),
      String(r.days.planned),
      String(r.pendingClock),
      decimalHours(r.split.comp10),
      decimalHours(r.split.comp25),
      r.elsewhereHidden ? "non communiqué" : decimalHours(r.elsewhereMin),
      r.elsewhereHidden ? "non communiqué" : decimalHours(r.elsewherePendingMin),
      decimalHours(r.restMin),
      decimalHours(r.restCreditMin),
      decimalHours(r.contractOt.ot10 + r.contractOt.ot20 + r.contractOt.ot50),
      decimalHours(r.leaveThresholdMin),
      cpCounted(r.absenceDates.conge_paye ?? [], p.cpUnit)
        .toString()
        .replace(".", ","),
      r.dayRate ? daysOf(r.dayRate.halves) : "",
      decimalHours(r.nightMin),
      cell(holidaysText(r)),
      cell(absencesText(r, p.cpUnit)),
    ].join(";"),
  );
  const body = "﻿" + [head.join(";"), ...rows].join("\r\n");
  // C07-287 : le nom du restaurant, sinon deux fichiers du même nom arrivent chez la comptable.
  const fileName = `altair-paie-${fileSlug((await requireEstablishment(s.ctx, est)).name)}-${month}.csv`;
  // Journal des fichiers générés (ADR-110) : inscrit avant de remettre le fichier ; un échec d'inscription = erreur 500.
  await logGeneratedDownload(s.ctx, {
    permission: "clock.manage",
    source: "data_export",
    fileName,
    disposition: "attachment",
    bytes: body,
    ip: requestIp(req),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
