/**
 * Fin de mois pour la comptable (v0.390) : variables de paie d'un salarié réunies en une ligne de textes, contrôles avant
 * l'envoi et comparaison avec la version envoyée. Fonctions pures (pas de base) ; le service est `services/month-close.ts`.
 *
 * ALTAIR ne fait pas la paie : ces lignes sont ce que la ou le comptable reçoit pour établir les bulletins. Aucun contrôle
 * n'empêche l'envoi ni la modification du planning après l'envoi : une modification est seulement tracée et montrée.
 */
import { pluriel } from "@/lib/format/pluriel";
import { reasonInWords } from "@/lib/team/coverage";
import { names, type MonthCheck } from "@/lib/team/month-checks";

export { monthChecks, type MonthCheck } from "@/lib/team/month-checks";

/** Colonnes d'une ligne de variables, dans l'ordre du tableau et du fichier Excel. `sensitive` : montants réservés (team.sensitive). */
export const VARIABLE_FIELDS = [
  { key: "contrat", label: "Contrat" },
  { key: "mouvement", label: "Entrée, sortie, avenant" },
  { key: "heures", label: "Heures travaillées" },
  // C02-263 : cadre au forfait en jours, décompte obligatoire en journées ou demi-journées (C. trav. D3171-10).
  { key: "joursForfait", label: "Jours travaillés (forfait en jours)" },
  { key: "comp10", label: "Complém. +10 %" },
  { key: "comp25", label: "Complém. +25 %" },
  // RHP-01 (v0.596) : heures majorées prévues au contrat (39 h : 36e à 39e heure), déjà payées dans le salaire mensuel.
  { key: "contratMaj", label: "Majorées du contrat (déjà dans le salaire)" },
  { key: "sup10", label: "Sup. au-delà du contrat +10 %" },
  { key: "sup20", label: "Sup. au-delà du contrat +20 %" },
  { key: "sup50", label: "Sup. au-delà du contrat +50 %" },
  // RH-02 (v0.542) : réglage « heures sup converties en repos » : ces heures ne sont pas dans les colonnes Sup. payées.
  { key: "repos", label: "Sup. converties en repos" },
  // Audit RH 21/12 (RH-02) : contreparties du travail de nuit et des jours fériés travaillés, décidées par le cabinet.
  { key: "nuit", label: "Heures de nuit (22 h - 7 h)" },
  { key: "feries", label: "Jours fériés travaillés" },
  { key: "repas", label: "Repas" },
  { key: "absences", label: "Absences" },
  { key: "injustifiees", label: "Absences injustifiées" },
  { key: "acompte", label: "Acompte", sensitive: true },
  { key: "saisie", label: "Saisie sur salaire", sensitive: true },
  { key: "primes", label: "Primes (brut)", sensitive: true },
  { key: "transport", label: "Transport (employeur)", sensitive: true },
  { key: "mutuelle", label: "Mutuelle", sensitive: true },
] as const;
export type VariableKey = (typeof VARIABLE_FIELDS)[number]["key"];
export type VariableRow = { employeeId: string; name: string; team: string; values: Record<VariableKey, string> };
export const visibleFields = (sensitive: boolean) =>
  VARIABLE_FIELDS.filter((f) => sensitive || !("sensitive" in f && f.sensitive));

/**
 * Dates d'absence en plages lisibles (RH-04, v0.542) : « du 01/12 au 03/12, le 15/12 ». Des jours qui se suivent forment une
 * plage ; le cabinet de paie en a besoin pour les indemnités journalières et la carence.
 */
export function absenceRanges(dates: readonly string[]): string {
  const days = [...new Set(dates)].sort();
  const fr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const next = (d: string) => {
    const x = new Date(`${d}T00:00:00Z`);
    x.setUTCDate(x.getUTCDate() + 1);
    return x.toISOString().slice(0, 10);
  };
  const out: string[] = [];
  for (let i = 0; i < days.length;) {
    let j = i;
    while (j + 1 < days.length && days[j + 1] === next(days[j]!)) j++;
    out.push(i === j ? `le ${fr(days[i]!)}` : `du ${fr(days[i]!)} au ${fr(days[j]!)}`);
    i = j + 1;
  }
  return out.join(", ");
}

/**
 * Les mêmes plages, avec la moitié de journée quand elle est seule (C02-244) : « 1,5 j (du 09/12 au 10/12) » ne disait pas
 * quel jour était pris à moitié, ni si c'était le matin. Matin et après-midi du même jour font une journée entière.
 */
export function absenceDays(days: readonly { date: string; part: string }[]): string {
  const dates = (part: string) => new Set(days.filter((d) => d.part === part).map((d) => d.date));
  const whole = dates("journee"),
    morning = dates("matin"),
    afternoon = dates("apres_midi");
  const only = (mine: ReadonlySet<string>, other: ReadonlySet<string>, label: string) => {
    const l = [...mine].filter((d) => !whole.has(d) && !other.has(d)).sort();
    return l.length ? [`${label} seulement le ${l.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`).join(", ")}`] : [];
  };
  const ranges = absenceRanges(days.map((d) => d.date));
  // Une seule moitié pour tous les jours : inutile de les redire.
  if (!whole.size && !afternoon.size && morning.size) return `${ranges}, matin`;
  if (!whole.size && !morning.size && afternoon.size) return `${ranges}, après-midi`;
  return [ranges, ...only(morning, afternoon, "matin"), ...only(afternoon, morning, "après-midi")].join(", ");
}
/** Absences telles qu'elles étaient écrites avant C02-244, sans la moitié de journée. */
const sansDemiJournee = (v: string) =>
  v.replace(/, (?:matin|après-midi)(?: seulement le \d\d\/\d\d(?:, \d\d\/\d\d)*)?(?=[,)])/g, "");

/** Congés payés tels qu'ils étaient écrits avant C02-255, sans les jours décomptés. */
const sansDecompte = (v: string) => v.replace(/ dont [\d,]+ décomptés?(?= \()/g, "");

/** Une valeur vide s'affiche « — » et ne compte pas comme une variable. */
export const EMPTY = "";

export type Change = {
  employeeId: string;
  name: string;
  field: VariableKey;
  label: string;
  before: string;
  after: string;
};

/** Colonne des fériés telle qu'elle était écrite avant la v0.889 : sans les heures après minuit. */
const feriesSansMinuit = (v: string) =>
  v
    .split(" · ")
    .filter((x) => !x.includes("(après minuit"))
    .map((x) => x.replace(/ \(dont [^)]*après minuit\)$/, ""))
    .join(" · ");

/** « 160,00 (dont 8,00 à venir) » : la part à venir, une fois faite comme prévu, ne change rien au bulletin (tour 174). */
const sansAVenir = (v: string) => v.replace(/ \((?:dont [^)]*)?à venir\)$/, "");
/** Total et part à venir séparés, pour deux vraies colonnes de nombres dans l'Excel (tour 176). */
export const hoursAndUpcoming = (v: string): [string, string] => {
  const total = sansAVenir(v);
  return [total, total === v ? "" : (/dont ([\d,]+) à venir/.exec(v)?.[1] ?? total)];
};
/** « Avenant au 12/11 (avant : CDI 24 h) » : le contrat d'avant n'est écrit que depuis le tour 248. */
const sansContratAvant = (v: string) => v.replace(/ \(avant : [^)]*\)/g, "");
/** Mêmes motifs d'absence dans un autre ordre : la même information (C12-169). */
const sansOrdre = (v: string) => v.split(" · ").sort().join(" · ");
/** « 300,00 € (Noël, Prime) » : mêmes primes, mêmes montants, noms dans un autre ordre (C12-185). */
const primesSansOrdre = (v: string) =>
  v.replace(/ \((.*)\)$/, (_, noms: string) => ` (${noms.split(", ").sort().join(", ")})`);

/**
 * Différences entre la version envoyée et les données d'aujourd'hui : ligne par ligne, colonne par colonne. Un salarié
 * apparu ou disparu depuis l'envoi donne une différence sur chaque colonne non vide. `sensitive` false : les montants
 * réservés ne sont ni comparés ni montrés.
 */
export function diffVariables(sent: readonly VariableRow[], now: readonly VariableRow[], sensitive: boolean): Change[] {
  const fields = visibleFields(sensitive);
  const before = new Map(sent.map((r) => [r.employeeId, r]));
  const after = new Map(now.map((r) => [r.employeeId, r]));
  const ids = [...new Set([...sent.map((r) => r.employeeId), ...now.map((r) => r.employeeId)])];
  const out: Change[] = [];
  for (const id of ids) {
    const b = before.get(id),
      a = after.get(id);
    const name = (a ?? b)!.name;
    for (const f of fields) {
      const x = b?.values[f.key] ?? EMPTY,
        y = a?.values[f.key] ?? EMPTY;
      // Un mois envoyé avant que les heures après minuit soient précisées n'est pas « modifié » pour autant.
      if (f.key === "feries" && !x.includes("après minuit") && x === feriesSansMinuit(y)) continue;
      if ((f.key === "absences" || f.key === "transport") && sansOrdre(x) === sansOrdre(y)) continue;
      // Mois envoyé avant que la moitié de journée ou les congés décomptés soient écrits : rien n'a changé non plus.
      if (f.key === "absences") {
        const z = x === sansDecompte(x) ? sansDecompte(y) : y;
        if (sansOrdre(x) === sansOrdre(z)) continue;
        if (x === sansDemiJournee(x) && sansOrdre(x) === sansOrdre(sansDemiJournee(z))) continue;
      }
      if (f.key === "mouvement" && !x.includes("(avant : ") && x === sansContratAvant(y)) continue;
      // Mois envoyé avant que les jours d'un forfait soient comptés (C02-263).
      if (f.key === "joursForfait" && b && !(f.key in b.values)) continue;
      // Mois envoyé quand la mutuelle était encore réclamée pour un stagiaire (C02-257).
      if (f.key === "mutuelle" && ((x === "Non renseignée" && y === EMPTY) || reasonInWords(x) === y)) continue;
      if ((f.key === "heures" || f.key === "joursForfait") && sansAVenir(x) === sansAVenir(y)) continue;
      if (f.key === "primes" && primesSansOrdre(x) === primesSansOrdre(y)) continue;
      if (x !== y) out.push({ employeeId: id, name, field: f.key, label: f.label, before: x, after: y });
    }
  }
  return out.sort((p, q) => p.name.localeCompare(q.name, "fr"));
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const monthBounds = (m: string) => {
  const y = Number(m.slice(0, 4)),
    mo = Number(m.slice(5, 7));
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { first: `${m}-01`, last: `${m}-${String(last).padStart(2, "0")}` };
};

/** Mois proposé par défaut : le mois précédent jusqu'au 10, le mois en cours ensuite (comme « Paie du mois »). */
export function defaultCloseMonth(today: string): string {
  const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  if (Number(today.slice(8, 10)) <= 10) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

/**
 * Audit RH du 20/12 (lot 3 « paie sans oubli ») : variables qui reviennent chaque mois. Présentes le mois précédent et
 * absentes ce mois-ci pour un salarié toujours là, elles sont le plus souvent un oubli (justificatif, mutuelle, saisie).
 */
export const RECURRING_FIELDS = ["transport", "mutuelle", "saisie"] as const satisfies readonly VariableKey[];

/** « 151,67 » → 151.67 ; vide ou illisible → null. Sert seulement à repérer un écart, jamais à un calcul de paie. */
const hoursOf = (s: string | undefined) => {
  if (!s) return null;
  const n = Number(sansAVenir(s).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

/** Une sortie est écrite sur la ligne : « Sortie le … » ou « Sorties les … ». */
const hasLeft = (row: VariableRow) => /Sorties? les? /.test(row.values.mouvement ?? "");

/**
 * Comparaison avec le mois précédent tel qu'il a été envoyé à la comptable (dernière version). Rien de bloquant :
 * orange quand une variable habituelle disparaît ou qu'un salarié du mois dernier n'a plus de ligne sans sortie connue,
 * bleu quand les heures changent fortement (au moins 40 % et 20 h) ou que le mois précédent n'a jamais été envoyé.
 * `sensitive` false : les montants réservés ne sont ni comparés ni cités.
 */
export function compareWithPrevious(
  establishmentId: string,
  month: string,
  previousMonth: string,
  prev: readonly VariableRow[] | null,
  now: readonly VariableRow[],
  sensitive: boolean,
): MonthCheck[] {
  const e = `?e=${establishmentId}`;
  if (!prev)
    return now.length
      ? [
          {
            key: "mois-precedent-absent",
            severity: "bleu",
            title: "Pas de comparaison avec le mois précédent",
            detail: `${monthLabel(previousMonth)} n'a pas été envoyé à la comptable depuis ALTAIR`,
            href: `/rh/fin-de-mois${e}&mois=${previousMonth}`,
            action: "Voir le mois",
          },
        ]
      : [];
  const out: MonthCheck[] = [];
  const nowBy = new Map(now.map((r) => [r.employeeId, r]));
  const fields = VARIABLE_FIELDS.filter(
    (f) => (RECURRING_FIELDS as readonly string[]).includes(f.key) && (sensitive || !("sensitive" in f && f.sensitive)),
  );
  const lost: string[] = [];
  const gone: { name: string }[] = [];
  const swings: string[] = [];
  for (const p of prev) {
    const n = nowBy.get(p.employeeId);
    if (!n) {
      if (!hasLeft(p)) gone.push({ name: p.name });
      continue;
    }
    if (hasLeft(n)) continue;
    for (const f of fields) {
      const before = p.values[f.key] ?? EMPTY;
      if (before && !(n.values[f.key] ?? EMPTY))
        lost.push(`${n.name} : ${f.label.toLowerCase()} (le mois dernier : ${before})`);
    }
    const a = hoursOf(p.values.heures),
      b = hoursOf(n.values.heures);
    if (a !== null && b !== null && a > 0 && Math.abs(b - a) >= 20 && Math.abs(b - a) / a >= 0.4)
      swings.push(`${n.name} (${p.values.heures} h → ${n.values.heures} h)`);
  }
  const list = (l: string[]) =>
    l.slice(0, 6).join(" ; ") + (l.length > 6 ? ` et ${pluriel(l.length - 6, "autre")}` : "");
  if (lost.length)
    out.push({
      key: "variable-disparue",
      severity: "orange",
      title: "Variable habituelle absente ce mois-ci",
      detail: list(lost),
      href: `/rh/fin-de-mois${e}&mois=${previousMonth}`,
      action: "Mois précédent",
    });
  if (gone.length)
    out.push({
      key: "salarie-disparu",
      severity: "orange",
      title: "Salarié du mois dernier sans ligne",
      detail: `${names(gone)} : ni heures ni variable ce mois-ci, et aucune sortie enregistrée`,
      href: `/equipe${e}`,
      action: "Équipe",
    });
  if (swings.length)
    out.push({
      key: "heures-ecart",
      severity: "bleu",
      title: "Heures très différentes du mois dernier",
      detail: list(swings),
      href: `/pointeuse/paie${e}&m=${month}`,
      action: "Vérifier",
    });
  return out;
}
