/** Registre de sécurité (audit 360°, chantier 06) : règles pures, sans base de données. */
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { sansAccent } from "@/lib/format/sans-accent";
import { TOPICS, WORKS_TOPIC, isNamedTopic, topicKey } from "./registers";

export const DEVICE_KINDS = [
  { code: "extincteur", label: "Extincteur", topic: "extincteurs" },
  { code: "couverture", label: "Couverture anti-feu", topic: null },
  { code: "alarme", label: "Alarme incendie", topic: "alarme" },
  { code: "eclairage", label: "Éclairage de sécurité", topic: "eclairage_securite" },
  { code: "desenfumage", label: "Désenfumage", topic: "alarme" },
  { code: "coupure", label: "Coupure gaz ou électricité", topic: null },
  { code: "secours", label: "Trousse de secours", topic: "trousse_secours" },
  { code: "defibrillateur", label: "Défibrillateur", topic: "defibrillateur" },
  { code: "autre", label: "Autre moyen de secours", topic: null },
] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number]["code"];
export const deviceLabel = (c: string) => DEVICE_KINDS.find((k) => k.code === c)?.label ?? c;

/** Contrôles du registre de sécurité : la dératisation et les analyses sont tenues dans HACCP. */
const HACCP_TOPICS = ["deratisation", "analyses"];
export const SAFETY_TOPICS = TOPICS.controle.filter((t) => !HACCP_TOPICS.includes(t.code));
export const isSafetyTopic = (code: string) => SAFETY_TOPICS.some((t) => t.code === code);
/** Contrôles qui portent sur les locaux et leurs installations : à refaire après un déménagement (C06-393). */
export const PREMISES_TOPICS = [
  "electricite",
  "gaz",
  "hotte",
  "alarme",
  "eclairage_securite",
  "commission_securite",
] as const;
/** Contrôles qu'une intervention d'entretien peut noter au registre en même temps (C06-057). */
export const REGISTER_CHOICES = SAFETY_TOPICS.filter(
  (t) => !isNamedTopic(t.code) && t.code !== "commission_securite",
).map(({ code, label }) => ({ code, label }));
/** Contrôles et visites du formulaire : les travaux ont le leur (C06-281). */
export const CONTROL_CHOICES = SAFETY_TOPICS.filter((t) => t.code !== WORKS_TOPIC);

export const RESULTS = [
  { code: "conforme", label: "Conforme" },
  { code: "reserves", label: "Avec réserves" },
  { code: "non_conforme", label: "Non conforme" },
] as const;
export type ResultCode = (typeof RESULTS)[number]["code"];
/** Résultat tel que le registre le montre. Rien de noté n'est pas « rien à signaler » : le rapport peut relever des défauts (C06-422). */
export const resultText = (e: { result: string | null; observations: string | null; source: string }): string =>
  [
    resultLabel(e.result) ?? (e.source === "document" ? "Résultat non noté, voir le rapport" : "Résultat non noté"),
    e.observations,
  ]
    .filter(Boolean)
    .join(". ");
/** Lignes de Documents dont le rapport écrit un contrôle au registre de sécurité. */
export const isSafetyReport = (slots: readonly string[]) =>
  SAFETY_TOPICS.some((t) => !!t.checklistCode && slots.includes(t.checklistCode));
/** Un contrôle non conforme, ou avec des réserves, reste à reprendre jusqu'à la prochaine ligne « Conforme » du même type. */
export const toRework = (result: string | null | undefined): result is "reserves" | "non_conforme" =>
  result === "reserves" || result === "non_conforme";
/**
 * Défauts encore ouverts, par contrôle : le dernier résultat noté compte. Un rapport déposé ne porte pas de résultat, il
 * ne lève donc pas une non-conformité notée avant lui ou le même jour. Lignes non annulées, la plus récente d'abord.
 */
export function openReworks<T extends { topic: string; title?: string; result: string | null }>(entries: readonly T[]) {
  const seen = new Map<string, T>();
  for (const e of entries) if (e.result && !seen.has(topicKey(e))) seen.set(topicKey(e), e);
  return new Map([...seen].flatMap(([k, e]) => (toRework(e.result) ? [[k, { ...e, result: e.result }] as const] : [])));
}
/**
 * Défaut réparé : le contrôle périodique n'est pas refait, sa prochaine date ne bouge pas. Proposée à la saisie, sinon ALTAIR
 * repartait pour un an depuis la réparation et la visite annuelle passait sans rappel (C05-106).
 */
export const dueAfterRepair = (
  line: { topic: string; rework: string | null; last: { nextDueOn: string | null } | null } | undefined,
  today: string,
): string =>
  line?.rework && !isNamedTopic(line.topic) && line.last?.nextDueOn && line.last.nextDueOn > today
    ? line.last.nextDueOn
    : "";
/** Contrôles attendus parce qu'un moyen de secours les demande (éclairage de sécurité, alarme, extincteurs, trousse, défibrillateur). */
export const topicsOfDevices = (kinds: readonly string[]) => [
  ...new Set(DEVICE_KINDS.flatMap((k) => (k.topic && kinds.includes(k.code) ? [k.topic as string] : []))),
];
/**
 * Matériel que rien n'oblige un restaurant à garder : une fois retiré, son contrôle n'est plus attendu (C06-339). Les
 * extincteurs, l'alarme, l'éclairage et la trousse restent dus, même retirés de la liste.
 */
const OPTIONAL_KINDS = ["defibrillateur"] as const satisfies readonly DeviceKind[];
export const retiredTopics = (devices: readonly { kind: string; active: boolean }[]) =>
  topicsOfDevices(
    OPTIONAL_KINDS.filter((k) => {
      const mine = devices.filter((d) => d.kind === k);
      return mine.length > 0 && mine.every((d) => !d.active);
    }),
  );
/**
 * Extincteur installé il y a plus de dix ans : sa révision en atelier se fait au plus tous les dix ans (INRS, ED 6054, relu le
 * 29/12/2026). « Révisé en 2026 » écrit dans la précision suffit à l'éteindre pour dix ans (C06-406), pas « à réviser en 2026 » (C06-421).
 */
export const EXTINGUISHER_YEARS = 10;
export function oldExtinguisher(
  d: { kind: string; installedOn: string | null; detail: string | null },
  today: string,
): boolean {
  if (d.kind !== "extincteur" || !d.installedOn) return false;
  const limit = addMonthsClamped(today, -12 * EXTINGUISHER_YEARS);
  if (d.installedOn >= limit) return false;
  return !revisedYears(d.detail).some((y) => y >= limit.slice(0, 4) && y <= today.slice(0, 4));
}
/** Ce qui annonce une révision, ou la nie, au lieu de la noter. */
const NOT_DONE =
  /\breviser|\ba (?:re)?(?:faire|voir|prevoir|programmer|planifier|demander)\b|\bprev(?:u|oir|ision)|\bprochain|\bprogramme|\bplanifi|\bdemand|\bavant\b|\bd'ici\b|\bdoit\b|\bdevr|\bsera\b|\bnon\b|\bpas\b|\bjamais\b|\bsans revis|\battente\b|\becheance/;
/** Années des révisions faites, écrites dans la précision d'un extincteur. */
function revisedYears(detail: string | null): string[] {
  return sansAccent(detail ?? "")
    .split(/[,;()\n]|\.\s|\bet\b|\bpuis\b/)
    .flatMap((part) => {
      const m = /revis[^\d]{0,30}(?:\d{1,2}\/){0,2}(20\d{2})/.exec(part);
      if (!m) return [];
      const rest = part.slice(m.index + m[0].length);
      // « Révisé 2016 à refaire 2026 » : la suite parle d'une autre date.
      const about = part.slice(0, m.index + m[0].length) + (/20\d{2}/.test(rest) ? "" : rest);
      return NOT_DONE.test(about) ? [] : [m[1]!];
    });
}
export const resultLabel = (c: string | null) => RESULTS.find((r) => r.code === c)?.label ?? null;

/**
 * Accidents bénins : conditions et contenu relus le 23/12/2026 dans le dossier « Registre des accidents du travail bénins »
 * de l'INRS. Le registre ne remplace jamais la déclaration quand il y a un arrêt ou des soins remboursables.
 */
export const ACCIDENT_NOTE =
  "Notez l'accident dans les 48 heures. Seulement pour un accident sans arrêt de travail ni soins remboursés. Sinon, déclarez-le sous 48 heures sur net-entreprises.fr. Chaque année du registre se garde 5 ans après sa fin. Ce modèle est à faire valider par un professionnel.";

/**
 * Formations à la sécurité suivies au registre. Seul le certificat de secouriste a une durée proposée : deux ans, relu le
 * 25/12/2026 sur inrs.fr (sauveteurs secouristes du travail). Pour les autres, le restaurant choisit sa date.
 * La formation à l'arrivée est due à chaque personne embauchée (Code du travail, L4141-2, relu le 29/12/2026).
 */
export const SAFETY_TRAININGS = [
  { code: "accueil", label: "Formation à la sécurité à l'arrivée", months: null },
  { code: "sst", label: "Sauveteur secouriste du travail (SST)", months: 24 },
  { code: "incendie", label: "Sécurité incendie et évacuation", months: null },
  { code: "electrique", label: "Habilitation électrique", months: null },
  { code: "securite", label: "Autre formation à la sécurité", months: null },
] as const;
export type SafetyTraining = (typeof SAFETY_TRAININGS)[number]["code"];
export const safetyTrainingLabel = (code: string, title?: string) =>
  code === "securite" && title ? title : (SAFETY_TRAININGS.find((t) => t.code === code)?.label ?? title ?? code);
/** Date de renouvellement proposée, ou null quand aucune durée n'est connue. */
export function trainingRenewal(code: SafetyTraining, doneOn: string): string | null {
  const months = SAFETY_TRAININGS.find((t) => t.code === code)?.months;
  return months ? addMonthsClamped(doneOn, months) : null;
}

/** Début d'une longue observation, coupé entre deux mots : une seule ligne de 2 000 caractères cachait les autres (C06-443). */
export function shortNote(note: string, max = 240): string {
  if (note.length <= max + 40) return note;
  const cut = note.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max / 2 ? space : max).trimEnd()}…`;
}
