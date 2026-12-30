/**
 * Appli Planning, tour 203 : ce qui a été envoyé au cabinet de paie pour un salarié, dit avec les mots et les chiffres de son
 * bulletin (heures en centièmes). Fonctions pures ; la lecture est dans `services/team/my-payslip-month.ts`.
 */
import { toDecimal } from "@/lib/finance";
import { hoursAndUpcoming, type VariableKey } from "@/lib/team/month-close";
import { ABSENCE_KINDS } from "@/lib/team/planning";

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
  { key: "injustifiees", label: "Absences injustifiées", unit: "" },
];
/** `note` : les dates, écrites sous le nom de la ligne. */
export type SentLine = { key: string; label: string; value: string; note?: string };

const amount = (v: string | undefined) => {
  const [total] = hoursAndUpcoming(v ?? "");
  return /^\d+(,\d+)?$/.test(total) ? toDecimal(total.replace(",", ".")) : null;
};
const sum = (sent: readonly SentValues[], key: VariableKey) =>
  sent.reduce((n, v) => n.plus(amount(v[key]) ?? toDecimal("0")), toDecimal("0"));

/** Lignes non vides, additionnées quand deux restaurants envoient chacun leur part. */
export function sentLines(sent: readonly SentValues[]): SentLine[] {
  const lines: SentLine[] = LINES.flatMap(({ key, label, unit }) => {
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
  return [...lines, ...datedLines(sent)];
}

const items = (sent: readonly SentValues[], key: VariableKey) =>
  sent.flatMap((v) => (v[key] ?? "").split(" · ")).filter(Boolean);

/**
 * Jours fériés travaillés et absences (tour 249) : deux lignes du bulletin que l'appli ne disait pas. Écrits dans l'envoi comme
 * « 11/11 Armistice 7,00 (dont 1,00 après minuit) » et « CP 7 j dont 6 décomptés (du 12/11 au 18/11) ».
 */
function datedLines(sent: readonly SentValues[]): SentLine[] {
  const holidays = items(sent, "feries").flatMap((x, i) => {
    const m = /^(\d\d\/\d\d) (.+) (\d+,\d\d)(?: \((.*)\))?$/.exec(x);
    if (!m) return [];
    const [, date, name, hours, detail] = m;
    return [
      {
        key: `ferie-${i}`,
        label: `Férié travaillé : ${name}`,
        value: `${hours} h`,
        note: [date, detail?.replace(/\d+,\d\d/, "$& h")].filter(Boolean).join(", "),
      },
    ];
  });
  const absences = items(sent, "absences").flatMap((x, i) => {
    const m = /^(.+?) (\d+(?:,\d+)?) j(?: dont ([\d,]+) (décomptés?))? \((.*)\)$/.exec(x);
    if (!m) return [];
    const [, short, days, counted, word, dates] = m;
    return [
      {
        key: `absence-${i}`,
        label: ABSENCE_KINDS.find((k) => k.short === short)?.label ?? short!,
        value: `${days} j`,
        note: counted ? `${dates}, ${counted} ${word}` : dates!,
      },
    ];
  });
  return [...holidays, ...absences];
}

/**
 * Les heures d'aujourd'hui ne sont plus celles envoyées. Chaque envoi est arrondi au centième d'heure : jusqu'à une minute par
 * restaurant, ce n'est pas un écart.
 */
export function hoursMoved(sent: readonly SentValues[], minutesNow: number): boolean {
  if (!sent.length) return false;
  return sum(sent, "heures").times(60).minus(String(minutesNow)).abs().greaterThan(String(sent.length));
}
