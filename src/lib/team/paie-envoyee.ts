/**
 * Appli Planning, tour 203 : ce qui a été envoyé au cabinet de paie pour un salarié, dit avec les mots et les chiffres de son
 * bulletin (heures en centièmes). Fonctions pures ; la lecture est dans `services/team/my-payslip-month.ts`.
 */
import { toDecimal } from "@/lib/finance";
import { hoursAndUpcoming, type VariableKey } from "@/lib/team/month-close";

export type SentValues = Partial<Record<VariableKey, string>>;

/** Lignes montrées au salarié. Jamais les montants : une prime ou une saisie se dit de vive voix ou sur le bulletin. */
const LINES: { key: VariableKey; label: string; unit: "h" | "" | "texte" }[] = [
  { key: "heures", label: "Heures travaillées", unit: "h" },
  { key: "comp10", label: "Heures complémentaires +10\u00a0%", unit: "h" },
  { key: "comp25", label: "Heures complémentaires +25\u00a0%", unit: "h" },
  { key: "sup10", label: "Heures supplémentaires +10\u00a0%", unit: "h" },
  { key: "sup20", label: "Heures supplémentaires +20\u00a0%", unit: "h" },
  { key: "sup50", label: "Heures supplémentaires +50\u00a0%", unit: "h" },
  { key: "repos", label: "Heures rendues en repos", unit: "h" },
  { key: "nuit", label: "Heures de nuit", unit: "h" },
  { key: "repas", label: "Repas", unit: "" },
  { key: "joursForfait", label: "Jours travaillés", unit: "texte" },
];

const amount = (v: string | undefined) => {
  const [total] = hoursAndUpcoming(v ?? "");
  return /^\d+(,\d+)?$/.test(total) ? toDecimal(total.replace(",", ".")) : null;
};
const sum = (sent: readonly SentValues[], key: VariableKey) =>
  sent.reduce((n, v) => n.plus(amount(v[key]) ?? toDecimal("0")), toDecimal("0"));

/** Lignes non vides, additionnées quand deux restaurants envoient chacun leur part. */
export function sentLines(sent: readonly SentValues[]): { key: VariableKey; label: string; value: string }[] {
  return LINES.flatMap(({ key, label, unit }) => {
    if (unit === "texte") {
      const value = sent
        .map((v) => v[key])
        .filter(Boolean)
        .join(" + ");
      return value ? [{ key, label, value }] : [];
    }
    const n = sum(sent, key);
    if (n.isZero()) return [];
    return [{ key, label, value: unit ? `${n.toFixed(2).replace(".", ",")} ${unit}` : n.toString() }];
  });
}

/**
 * Les heures d'aujourd'hui ne sont plus celles envoyées. Chaque envoi est arrondi au centième d'heure : jusqu'à une minute par
 * restaurant, ce n'est pas un écart.
 */
export function hoursMoved(sent: readonly SentValues[], minutesNow: number): boolean {
  if (!sent.length) return false;
  return sum(sent, "heures").times(60).minus(String(minutesNow)).abs().greaterThan(String(sent.length));
}
