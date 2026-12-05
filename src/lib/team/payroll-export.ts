/**
 * Document de fin de mois pour la comptabilité (V2 §5, v0.188) : mêmes données en CSV, Excel et PDF.
 * Heures contractuelles, travaillées, complémentaires, supplémentaires (tranches HCR), absences et congés, retards,
 * pauses, repas, primes (éléments variables) et anomalies non résolues. Préparation de paie : pas un bulletin.
 */
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { Money } from "@/lib/finance";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { csvTable } from "@/lib/web/csv";
import { contractKindLabel } from "./hr";
import { decimalHours } from "./payroll";
import type { PayrollRow } from "@/lib/services/payroll";

export type PayrollMonthData = { month: string; from: string; to: string; weeks: number; rows: PayrollRow[]; absenceKinds: readonly { code: string; label: string }[] };

const n = (v: number) => String(v).replace(".", ",");
const money = (v: string) => v.replace(".", ",");
export const bonusTotal = (r: PayrollRow) => (r.bonuses === null ? null : Money.sum(r.bonuses.map((b) => Money.of(b.amountGross))).toFixed());

/** En-tête et lignes du tableau (l'ordre des 24 premières colonnes est celui de l'export v0.187, pour ne pas casser un import existant). */
export function payrollTable(p: PayrollMonthData): { head: string[]; rows: string[][] } {
  const kinds = p.absenceKinds;
  const head = ["Salarié", "Équipe", "Contrat", "Heures hebdo contrat", "Heures travaillées", "Heures prévues au planning", "Heures complémentaires", "Heures sup +10 %", "Heures sup +20 %", "Heures sup +50 %",
    "Repas pris sur place", ...kinds.map((k) => `${k.label} (jours)`), "Absences injustifiées", "Jours validés", "Jours pointés", "Jours d'après le planning", "Pointages à valider",
    "Dont complémentaires +10 %", "Dont complémentaires +25 %", "Heures validées ou pointées des mêmes semaines dans les autres établissements de la société", "Heures seulement planifiées dans les autres établissements (non comptées dans le seuil)",
    // v0.188 (V2 §5) : document de fin de mois complet.
    "Heures contractuelles des semaines du mois", "Base mensualisée du contrat (heures)", "Retards (nombre)", "Retards (heures)", "Dépassements (heures)", "Pauses (heures)",
    "Corrections d'heures (shifts)", "Primes (brut, €)", "Détail des primes", "Anomalies non résolues"];
  const rows = p.rows.map((r) => {
    const total = bonusTotal(r);
    return [
      r.employee.name, r.employee.team, r.contract ? contractKindLabel(r.contract.kind) : "", r.contract?.weeklyHours?.replace(".", ",") ?? "",
      decimalHours(r.workedMin), decimalHours(r.plannedMin), decimalHours(r.split.complementary), decimalHours(r.split.ot10), decimalHours(r.split.ot20), decimalHours(r.split.ot50),
      String(r.meals), ...kinds.map((k) => n(r.absences[k.code] ?? 0)), String(r.noShows), String(r.days.validated), String(r.days.clock), String(r.days.planned), String(r.pendingClock),
      decimalHours(r.split.comp10), decimalHours(r.split.comp25), r.elsewhereHidden ? "non communiqué" : decimalHours(r.elsewhereMin), r.elsewhereHidden ? "non communiqué" : decimalHours(r.elsewherePendingMin),
      r.contractMin === null ? "Donnée manquante" : decimalHours(r.contractMin), r.contractMonthly === null ? "Donnée manquante" : money(r.contractMonthly),
      String(r.late.count), decimalHours(r.late.minutes), decimalHours(r.overrunMin), decimalHours(r.breakMin), String(r.corrections),
      total === null ? "non communiqué" : money(total), r.bonuses === null ? "non communiqué" : r.bonuses.map((b) => `${b.label} ${money(b.amountGross)} €`).join(" | "),
      r.anomalies.join(" | "),
    ];
  });
  return { head, rows };
}

export function payrollCsv(p: PayrollMonthData): string {
  const t = payrollTable(p);
  return csvTable(t.head, t.rows);
}

export function payrollXlsx(p: PayrollMonthData): Uint8Array {
  const t = payrollTable(p);
  return xlsxDoc(`Paie ${p.month}`, t.head, t.rows, { moneyColumns: ["Primes (brut, €)"] });
}

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const fr = (d: string) => d.split("-").reverse().join("/");

export async function payrollPdf(p: PayrollMonthData, meta: { establishment: string; generatedBy: string; generatedAt: Date }): Promise<Uint8Array> {
  const label = `${MONTHS[Number(p.month.slice(5, 7)) - 1]} ${p.month.slice(0, 4)}`;
  const h = (m: number) => (m ? decimalHours(m) : "—");
  const blocks: Block[] = [
    { kind: "title", text: `Préparation de la paie · ${label}` },
    { kind: "subtitle", text: `${meta.establishment} · semaines du lundi ${fr(p.from)} au dimanche ${fr(p.to)} (${p.weeks} semaines)` },
    { kind: "para", size: 8, text: `Généré par ${meta.generatedBy} le ${meta.generatedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}. Heures en décimal (7,50 = 7 h 30). Source : shift validé, sinon pointage, sinon planning (signalé).` },
    { kind: "table", size: 7, columns: [
      { label: "Salarié", width: 3 }, { label: "Contrat", width: 2 }, { label: "Contrat (h)", width: 1.3, align: "right" }, { label: "Travaillées", width: 1.4, align: "right" },
      { label: "Compl.", width: 1.1, align: "right" }, { label: "Sup 10/20/50 %", width: 2, align: "right" }, { label: "Absences et congés", width: 2.4 },
      { label: "Retards", width: 1.4, align: "right" }, { label: "Pauses", width: 1.1, align: "right" }, { label: "Repas", width: 0.9, align: "right" }, { label: "Primes", width: 1.3, align: "right" },
    ], rows: p.rows.map((r) => {
      const total = bonusTotal(r);
      return [
        `${r.employee.name}\n${r.employee.team}`, r.contract ? `${contractKindLabel(r.contract.kind)}${r.contract.weeklyHours ? ` ${r.contract.weeklyHours.replace(/\.00$/, "").replace(".", ",")} h` : ""}` : "Aucun contrat",
        r.contractMin === null ? "—" : decimalHours(r.contractMin), h(r.workedMin), h(r.split.complementary), `${h(r.split.ot10)} / ${h(r.split.ot20)} / ${h(r.split.ot50)}`,
        [...Object.entries(r.absences).map(([k, v]) => `${p.absenceKinds.find((x) => x.code === k)?.label ?? k} ${n(v)} j`), r.noShows ? `Absence injustifiée ${r.noShows}` : ""].filter(Boolean).join("\n") || "—",
        r.late.count ? `${r.late.count} · ${decimalHours(r.late.minutes)}` : "—", h(r.breakMin), r.meals ? String(r.meals) : "—", total === null ? "n.c." : total === "0.00" ? "—" : `${money(total)} €`,
      ];
    }) },
  ];
  const anomalies = p.rows.filter((r) => r.anomalies.length);
  blocks.push({ kind: "heading", text: anomalies.length ? "Anomalies non résolues" : "Anomalies non résolues : aucune" });
  if (anomalies.length) blocks.push({ kind: "list", items: anomalies.map((r) => `${r.employee.name} : ${r.anomalies.join(", ")}`) });
  const corrected = p.rows.filter((r) => r.corrections);
  if (corrected.length) blocks.push({ kind: "para", size: 8, text: `Heures corrigées à la validation (journal avec ancienne valeur, nouvelle, auteur, date et motif dans ALTAIR) : ${corrected.map((r) => `${r.employee.name} (${r.corrections})`).join(", ")}.` });
  blocks.push({ kind: "space" }, { kind: "para", size: 7, text: "Convention collective HCR : 36e à 39e heure +10 %, 40e à 43e +20 %, au-delà +50 % ; temps partiel : heures complémentaires +10 % jusqu'au dixième du contrat, +25 % au-delà. Non traités : contingent annuel, repos compensateur, modulation, cadres au forfait. Primes « n.c. » : montants non communiqués à ce profil. Document de préparation à faire vérifier par le cabinet de paie ; il ne remplace pas le bulletin." });
  return renderPdf(blocks, { title: `Préparation de la paie ${label} - ${meta.establishment}`, author: "ALTAIR", footer: `Paie ${label} · ${meta.establishment}` });
}
