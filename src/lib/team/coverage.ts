/**
 * Mutuelle d'un salarié : motifs de dispense, texte envoyé au comptable à la fin du mois et part de l'employeur. La part de
 * l'employeur est d'au moins la moitié de la cotisation (L911-7 du Code de la sécurité sociale ; Service-Public Entreprendre F33754,
 * lu le 30/12/2026). Module pur.
 */
import { D } from "@/lib/finance/decimal";
import { addDays } from "./planning";

export const DISPENSE_REASONS = [
  { code: "cdd_court", label: "CDD ou contrat de mission de moins de 3 mois" },
  { code: "cdd_long_individuel", label: "CDD d'au moins 12 mois, couvert par une assurance individuelle" },
  { code: "temps_tres_partiel", label: "Temps très partiel : cotisation ≥ 10 % de la rémunération brute" },
  { code: "ayant_droit", label: "Déjà couvert comme ayant droit (conjoint, parent)" },
  { code: "couverture_obligatoire", label: "Déjà couvert par un autre contrat collectif obligatoire" },
  { code: "c2s", label: "Bénéficiaire de la complémentaire santé solidaire (C2S)" },
  { code: "contrat_individuel", label: "Contrat individuel en cours à l'embauche (jusqu'à son échéance)" },
  { code: "autre", label: "Autre cas prévu par l'acte de mise en place" },
] as const;

const reasonLabel = (code: string) => DISPENSE_REASONS.find((r) => r.code === code)?.label ?? code;

export interface Coverage {
  kind: string;
  dispenseReason: string | null;
  employeeShare: string | null;
  startDate: string;
  endDate: string | null;
}

const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * Mutuelle du mois `[first, last]`, en texte. Changée en cours de mois, chaque période est écrite avec ses dates : seule la dernière
 * partait au comptable, comme si elle couvrait tout le mois (C02-330). Chaque jour, la ligne commencée le plus tard l'emporte ; une
 * adhésion jamais arrêtée reprend donc après une dispense finie, comme sur la fiche du salarié, dans le mois et les suivants
 * (C02-333). À date de début égale, la dernière de la liste. Vide si aucune ligne ne touche le mois.
 */
export function coverageText(
  lines: readonly Coverage[],
  first: string,
  last: string,
  money: (v: string) => string,
): string {
  const latestFirst = [...lines].sort((a, b) => a.startDate.localeCompare(b.startDate)).reverse();
  const periods: { line: Coverage; from: string; to: string }[] = [];
  let before: Coverage | undefined;
  for (let day = first; day <= last; day = addDays(day, 1)) {
    const line = latestFirst.find((c) => c.startDate <= day && (!c.endDate || c.endDate >= day));
    if (line && line === before) periods.at(-1)!.to = day;
    else if (line) periods.push({ line, from: day, to: day });
    before = line;
  }
  return periods
    .map(({ line: c, from, to }) => {
      const what =
        c.kind === "dispense"
          ? `Dispense${c.dispenseReason ? ` : ${reasonLabel(c.dispenseReason)}` : ""}`
          : `Adhésion${c.employeeShare ? `, part salarié ${money(c.employeeShare)}` : ""}`;
      return `${what}${from > first ? ` à partir du ${fr(from)}` : ""}${to < last ? ` jusqu'au ${fr(to)}` : ""}`;
    })
    .join(" · ");
}

/** Mois envoyé quand le motif partait en code (« Dispense (ayant_droit) ») : le même texte, en clair (C02-329). */
export const reasonInWords = (sent: string) =>
  sent.replace(/^Dispense \(([a-z0-9_]+)\)$/, (_, code: string) => `Dispense : ${reasonLabel(code)}`);

/** Part de l'employeur sous la moitié de la cotisation ; faux quand l'une des deux parts n'est pas connue. */
export const employerShareLow = (c: { employerShare: string | null; employeeShare: string | null }): boolean =>
  c.employerShare !== null && c.employeeShare !== null && new D(c.employerShare).lt(c.employeeShare);
