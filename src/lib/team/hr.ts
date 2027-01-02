/**
 * Référentiels RH (convention collective HCR, IDCC 1979) et contrôles de saisie purs.
 * Les montants légaux (SMIC, minima conventionnels) ne sont pas codés en dur : ils changent par avenant.
 */
import { type employeeContracts } from "@/lib/db/schema";

export const CONTRACT_KINDS = [
  { code: "cdi", label: "CDI" },
  { code: "cdd", label: "CDD" },
  { code: "extra", label: "Extra (CDD d'usage)" },
  { code: "saisonnier", label: "Saisonnier" },
  { code: "apprentissage", label: "Apprentissage" },
  { code: "professionnalisation", label: "Professionnalisation" },
  { code: "stage", label: "Stage (convention)" },
  { code: "dirigeant", label: "Dirigeant non salarié" },
] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number]["code"];
export const contractKindLabel = (k: string) => CONTRACT_KINDS.find((x) => x.code === k)?.label ?? k;
/** Contrats qui exigent une date de fin. */
export const FIXED_TERM: readonly ContractKind[] = [
  "cdd",
  "extra",
  "saisonnier",
  "apprentissage",
  "professionnalisation",
  "stage",
];

export const CATEGORIES = [
  { code: "employe", label: "Employé" },
  { code: "agent_maitrise", label: "Agent de maîtrise" },
  { code: "cadre", label: "Cadre" },
] as const;
export const categoryLabel = (c: string) => CATEGORIES.find((x) => x.code === c)?.label ?? c;

/** Grille HCR : niveaux I à V, échelons 1 à 3. */
export const HCR_LEVELS = ["I", "II", "III", "IV", "V"] as const;
export const HCR_STEPS = ["1", "2", "3"] as const;

/**
 * Postes proposés à la création d'un contrat (liste du porteur, 2026-12-08) : pôle, statut et classification HCR
 * (niveau-échelon à mettre au contrat). Choisir un poste préremplit niveau, échelon et statut, qui restent modifiables.
 * Les postes cadres sont volontairement absents de la liste.
 * Commis de cuisine (demande de Jonas du 25/12/2026) : deux entrées, car un titulaire du CAP cuisine ou du CQP est classé au
 * minimum niveau II échelon 1 (avenant n° 30 du 31/05/2022, annexe 3 ; vérifié le 25/12/2026).
 */
export const HCR_POSITIONS = [
  { pole: "Salle", label: "Serveur", category: "employe", level: "I", step: "2" },
  { pole: "Salle", label: "Chef de rang", category: "employe", level: "II", step: "1" },
  { pole: "Salle", label: "1er chef de rang", category: "employe", level: "III", step: "1" },
  { pole: "Salle", label: "Assistant manager", category: "employe", level: "III", step: "2" },
  { pole: "Salle", label: "Manager junior", category: "agent_maitrise", level: "IV", step: "1" },
  { pole: "Salle", label: "Manager de restaurant", category: "agent_maitrise", level: "IV", step: "2" },
  { pole: "Salle", label: "Directeur adjoint", category: "agent_maitrise", level: "IV", step: "3" },
  { pole: "Salle", label: "Directeur de salle", category: "agent_maitrise", level: "IV", step: "3" },
  { pole: "Salle", label: "Directeur de restaurant", category: "agent_maitrise", level: "IV", step: "3" },
  { pole: "Bar", label: "Barman", category: "employe", level: "II", step: "1" },
  { pole: "Bar", label: "1er barman", category: "employe", level: "II", step: "2" },
  { pole: "Bar", label: "Chef barman", category: "employe", level: "III", step: "1" },
  { pole: "Accueil", label: "Hôtesse d'accueil", category: "employe", level: "I", step: "2" },
  { pole: "Accueil", label: "Responsable hôtesse", category: "employe", level: "II", step: "2" },
  { pole: "Cuisine", label: "Employé polyvalent", category: "employe", level: "I", step: "2" },
  { pole: "Cuisine", label: "Commis de cuisine", category: "employe", level: "I", step: "2" },
  { pole: "Cuisine", label: "Commis de cuisine diplômé", category: "employe", level: "II", step: "1" },
  { pole: "Cuisine", label: "Demi-chef de partie", category: "employe", level: "II", step: "2" },
  { pole: "Cuisine", label: "Chef de partie", category: "employe", level: "III", step: "1" },
  { pole: "Cuisine", label: "Sous-chef junior", category: "employe", level: "III", step: "3" },
  { pole: "Cuisine", label: "Sous-chef", category: "agent_maitrise", level: "IV", step: "1" },
  { pole: "Cuisine", label: "Chef adjoint", category: "agent_maitrise", level: "IV", step: "3" },
  { pole: "Cuisine", label: "Chef de cuisine", category: "agent_maitrise", level: "IV", step: "3" },
] as const;
export const HCR_POLES = ["Salle", "Bar", "Accueil", "Cuisine"] as const;
/**
 * Mandats proposés pour un « Dirigeant non salarié » (demande de Jonas du 19/12) : pas de poste HCR, pas de DPAE, pas de
 * paie ; présent au planning dans l'équipe Direction.
 */
export const DIRIGEANT_ROLES = ["Gérant", "Co-gérant", "Président", "Directeur général"] as const;
export const hcrPosition = (label: string | null | undefined) => HCR_POSITIONS.find((p) => p.label === label) ?? null;

export const CDD_REASONS = [
  { code: "remplacement", label: "Remplacement d'un salarié absent" },
  { code: "accroissement", label: "Accroissement temporaire d'activité" },
  { code: "saisonnier", label: "Emploi saisonnier" },
  { code: "usage", label: "Emploi d'usage (extra)" },
] as const;

export const MEAL_BENEFITS = [
  { code: "nature", label: "Avantage en nature (repas pris sur place)" },
  { code: "indemnite", label: "Indemnité compensatrice de repas" },
  { code: "aucun", label: "Aucun" },
] as const;

export const DEFAULT_TEAMS = ["Cuisine", "Salle", "Bar", "Accueil", "Plonge", "Direction"] as const;

const onlyDigits = (s: string) => s.replace(/[\s.-]/g, "").toUpperCase();

/**
 * Numéro de sécurité sociale (NIR) : 13 caractères + clé de 2 chiffres.
 * Corse : « 2A » / « 2B » remplacés par 19 / 18 pour le calcul de la clé.
 */
export function normalizeNir(raw: string): string | null {
  const s = onlyDigits(raw);
  if (!/^[123478]\d{4}(\d{2}|2A|2B)\d{6}\d{2}$/.test(s)) return null;
  const body = s.slice(0, 13).replace("2A", "19").replace("2B", "18");
  const key = Number(s.slice(13));
  const mod = Number(BigInt(body) % 97n);
  return 97 - mod === key ? s : null;
}

/** IBAN : contrôle modulo 97 (ISO 13616). */
export function normalizeIban(raw: string): string | null {
  // « IBAN : FR76 3000-… », comme sur un RIB copié.
  const s = raw
    .replace(/^\s*IBAN\s*:?/i, "")
    .replace(/[\s.-]/g, "")
    .toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return null;
  const moved = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const ch of moved) rest = (rest * 10 + Number(ch)) % 97;
  return rest === 1 ? s : null;
}

/** Affichage masqué : seuls les 4 derniers caractères restent visibles. */
export const mask = (v: string) => `${"•".repeat(Math.max(0, v.length - 4))}${v.slice(-4)}`;
export const formatIban = (v: string) => v.replace(/(.{4})/g, "$1 ").trim();

/** Contrat en cours à une date : début ≤ date et (pas de fin ou fin ≥ date). */
export function isActiveOn(c: { startDate: string; endDate: string | null }, day: string) {
  return c.startDate <= day && (c.endDate === null || c.endDate >= day);
}

/**
 * Dernier jour du contrat quand `day` tombe après lui et qu'aucun autre contrat ne court ce jour-là ; sinon null. Même règle
 * pour un shift saisi par le responsable et pour une absence demandée par le salarié.
 */
export function contractEndedBefore(
  contracts: readonly { startDate: string; endDate: string | null; endReason: string | null }[],
  day: string,
): string | null {
  if (contracts.some((c) => isActiveOn(c, day))) return null;
  return (
    contracts
      .filter((c) => c.endDate && c.endDate < day && c.endReason !== "avenant")
      .map((c) => c.endDate!)
      .sort()
      .pop() ?? null
  );
}

/** Fin du contrat quand le mois entier tombe après elle, sans autre contrat qui y commence ; sinon null. */
export const monthAfterContract = (
  contracts: Parameters<typeof contractEndedBefore>[0],
  from: string,
  to: string,
): string | null =>
  contracts.some((c) => c.startDate > from && c.startDate <= to) ? null : contractEndedBefore(contracts, from);

/** Fin du dernier contrat quand plus aucun ne court aujourd'hui ni ne commence plus tard ; sinon null. */
export const leftOn = (contracts: Parameters<typeof contractEndedBefore>[0], today: string): string | null =>
  contracts.some((c) => c.startDate > today) ? null : contractEndedBefore(contracts, today);

/**
 * Regroupe contrats et avenants par embauche : un avenant pointe vers la version qu'il modifie (qui peut elle-même être un avenant).
 * Retourne, pour chaque contrat initial, ses versions dans l'ordre chronologique.
 */
export function contractChains<C extends { id: string; amendsId: string | null; startDate: string }>(
  contracts: C[],
): { root: C; versions: C[] }[] {
  const byId = new Map(contracts.map((c) => [c.id, c]));
  const rootOf = (c: C): C => {
    let cur = c;
    for (let i = 0; i < 100 && cur.amendsId && byId.has(cur.amendsId); i++) cur = byId.get(cur.amendsId)!;
    return cur;
  };
  const chains = new Map<string, { root: C; versions: C[] }>();
  for (const c of contracts) {
    const r = rootOf(c);
    const ch = chains.get(r.id) ?? { root: r, versions: [] };
    ch.versions.push(c);
    chains.set(r.id, ch);
  }
  for (const ch of chains.values()) ch.versions.sort((a, b) => a.startDate.localeCompare(b.startDate));
  return [...chains.values()].sort((a, b) => b.root.startDate.localeCompare(a.root.startDate));
}

/**
 * Embauche à prendre pour un document daté du jour : celle en cours, sinon la dernière commencée, sinon la prochaine.
 * Un contrat déjà saisi pour plus tard (CDI après un CDD, par exemple) ne remplace pas celui d'aujourd'hui.
 */
export function chainToday<Ch extends { root: { startDate: string }; versions: { endDate: string | null }[] }>(
  chains: Ch[],
  today: string,
): Ch | undefined {
  const started = chains.filter((ch) => ch.root.startDate <= today);
  const running = started.find((ch) => {
    const end = ch.versions[ch.versions.length - 1]!.endDate;
    return !end || end >= today;
  });
  return running ?? started[0] ?? chains[0];
}

/** Embauches terminées à cette date, la plus récente d'abord (`chains` est rangé ainsi). */
export const endedChains = <Ch extends { versions: { endDate: string | null }[] }>(chains: Ch[], today: string): Ch[] =>
  chains.filter((ch) => {
    const end = ch.versions[ch.versions.length - 1]!.endDate;
    return !!end && end <= today;
  });

/**
 * Embauches qui demandent des papiers de départ : celle du jour dès que sa fin est connue, puis les précédentes, même après
 * une réembauche (C12-208). Des extras, seule la dernière mission finie est proposée : il y en a une par vacation.
 */
export function leavingChains<
  Ch extends { root: { startDate: string; kind: string }; versions: { endDate: string | null }[] },
>(chains: Ch[], today: string): Ch[] {
  const now = chainToday(chains, today);
  const ended = endedChains(chains, today);
  const before = ended.filter((ch) => ch !== now && (ch.root.kind !== "extra" || ch === ended[0]));
  return [...(now?.versions[now.versions.length - 1]!.endDate ? [now] : []), ...before];
}

/** Dernière version de contrat en vigueur sur une période, toutes embauches confondues ; null sans contrat (C02-073). */
export function versionInPeriod<V extends { startDate: string; endDate: string | null }>(
  chains: readonly { versions: readonly V[] }[],
  from: string,
  to: string,
): V | null {
  return (
    chains
      .flatMap((ch) => ch.versions)
      .filter((v) => v.startDate <= to && (!v.endDate || v.endDate >= from))
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .at(-1) ?? null
  );
}

/** Version du contrat applicable ce jour-là : un avenant qui prend effet plus tard n'est pas encore le contrat. */
export function versionToday<V extends { startDate: string; endDate: string | null }>(versions: V[], today: string): V {
  const started = versions.filter((v) => v.startDate <= today);
  return started[started.length - 1] ?? versions[0]!;
}

/**
 * Fin réelle d'une version de contrat (C02-189). Un avenant clôt la version précédente la veille de son effet : cette date
 * n'est pas la fin du contrat, qui est celle de la dernière version. `next` = l'avenant qui prend la suite, s'il y en a un.
 */
export function endAfterAmendments<
  C extends { id: string; amendsId: string | null; endDate: string | null; endReason: string | null },
>(contracts: readonly C[], c: C): { endDate: string | null; endReason: string | null; next: C | null } {
  const after = (v: C) => contracts.find((x) => x.amendsId === v.id) ?? null;
  const next = after(c);
  let last = c;
  for (let i = 0, n = next; n && i < 100; i++, n = after(n)) last = n;
  return { endDate: last.endDate, endReason: last.endReason, next };
}

type Version = { id: string; amendsId: string | null; startDate: string; createdAt: Date };

/** La version et toutes celles qu'elle modifie, de la plus récente à l'origine. */
function behind<V extends Version>(c: V, contracts: readonly V[]): V[] {
  const out: V[] = [];
  for (let v: V | undefined = c; v && out.length < 100;) {
    out.push(v);
    const from: string | null = v.amendsId;
    v = from ? contracts.find((x) => x.id === from) : undefined;
  }
  return out;
}

/** L'avenant temporaire que cette version clôt : écrit du même geste, donc à la même heure exacte. */
const openedBy = <V extends Version>(r: V, contracts: readonly V[]): V | undefined =>
  behind(r, contracts)
    .slice(1)
    .find((a) => a.amendsId && a.createdAt.getTime() === r.createdAt.getTime());

/**
 * Avenant temporaire (tour 167), sinon null : dernier jour, début du provisoire et version qui le clôt. Un changement fait pendant
 * le provisoire s'arrête le même jour. Deux avenants saisis l'un après l'autre n'en font pas un avenant temporaire.
 */
export function temporary<V extends Version>(
  c: V,
  contracts: readonly V[],
): { until: string; since: string; back: V } | null {
  for (const back of contracts) {
    if (back.id === c.id) continue;
    const opener = openedBy(back, contracts);
    if (
      opener &&
      behind(back, contracts).some((v) => v.id === c.id) &&
      behind(c, contracts).some((v) => v.id === opener.id)
    )
      return { until: dayBefore(back.startDate), since: opener.startDate, back };
  }
  return null;
}
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
export const temporaryUntil = <V extends Version>(c: V, contracts: readonly V[]): string | null =>
  temporary(c, contracts)?.until ?? null;

/** Dates d'effet des avenants qui suivent cette version, dans l'ordre. */
export function amendmentsAfter(
  contracts: readonly { id: string; amendsId: string | null; startDate: string }[],
  c: { id: string },
) {
  const out: string[] = [];
  for (let id = c.id; out.length < 100;) {
    const next = contracts.find((x) => x.amendsId === id);
    if (!next) break;
    out.push(next.startDate);
    id = next.id;
  }
  return out;
}

type Terms = Pick<
  typeof employeeContracts.$inferSelect,
  | "kind"
  | "position"
  | "level"
  | "step"
  | "category"
  | "weeklyHours"
  | "hourlyRateGross"
  | "monthlyGross"
  | "timeMeasure"
  | "cddReason"
  | "replacedPerson"
  | "partTimeSchedule"
  | "internTutor"
  | "internPlace"
  | "mealBenefit"
>;

/** Ce qu'un avenant temporaire rend à sa fin. */
export function returnedTerms(c: Terms): Terms {
  const { kind, position, level, step, category, weeklyHours, hourlyRateGross, monthlyGross, timeMeasure } = c;
  const { cddReason, replacedPerson, partTimeSchedule, internTutor, internPlace, mealBenefit } = c;
  return {
    ...{ kind, position, level, step, category, weeklyHours, hourlyRateGross, monthlyGross, timeMeasure },
    ...{ cddReason, replacedPerson, partTimeSchedule, internTutor, internPlace, mealBenefit },
  };
}

/**
 * Retour aux conditions d'avant, déjà écrit dans l'avenant temporaire : pas de document. Ses conditions changées depuis, c'est un
 * avenant comme un autre, à signer. `base` : seulement si ces conditions sont celles de cette version.
 */
export function isReturn<V extends Version & Terms>(r: V, contracts: readonly V[], base?: string): boolean {
  const from = openedBy(r, contracts)?.amendsId;
  const before = from && (!base || base === from) ? contracts.find((x) => x.id === from) : undefined;
  return !!before && JSON.stringify(returnedTerms(before)) === JSON.stringify(returnedTerms(r));
}

/** Numéro d'un avenant dans la suite des versions : le retour d'un avenant temporaire n'est pas un document, il n'en prend pas. */
export const amendmentNumber = <V extends Version & Terms>(versions: readonly V[], i: number): number =>
  i - versions.slice(0, i).filter((v) => isReturn(v, versions)).length;

/**
 * Contrat entier derrière une version : début de la première version de même nature, fin de la dernière (C02-190). La durée
 * d'un CDD et celle de l'essai se comptent depuis l'embauche, pas depuis le dernier avenant.
 */
export function wholeContract<
  C extends {
    id: string;
    amendsId: string | null;
    kind: string;
    startDate: string;
    endDate: string | null;
    endReason: string | null;
  },
>(contracts: readonly C[], c: C): C {
  let first = c;
  for (let i = 0; i < 100; i++) {
    const before = contracts.find((x) => x.id === first.amendsId);
    if (!before || before.kind !== c.kind) break;
    first = before;
  }
  const { next, ...end } = endAfterAmendments(contracts, c);
  // Un avenant qui change la nature du contrat (CDD devenu CDI) termine bien la durée du CDD.
  const same = !next || next.kind === c.kind;
  return { ...c, startDate: first.startDate, ...(same ? end : {}) };
}

/** Contrat à montrer en tête de fiche : celui en cours, sinon le dernier, sinon le prochain, et le début de l'embauche. */
export function contractToShow<C extends { id: string; startDate: string; endDate: string | null }>(
  chains: { root: C; versions: C[] }[],
  current: C | null,
  today: string,
): { version: C | null; since: string | null } {
  const chain = current ? chains.find((ch) => ch.versions.some((v) => v.id === current.id)) : chainToday(chains, today);
  const version = current ?? (chain ? versionToday(chain.versions, today) : null);
  return { version, since: chain?.root.startDate ?? version?.startDate ?? null };
}

/** Durée du contrat en mots : « Forfait en jours », même si l'ancienne durée horaire est gardée ; null si elle manque. */
export const contractDuration = (c: { weeklyHours: string | null; timeMeasure?: string | null }): string | null =>
  c.timeMeasure === "jours"
    ? "Forfait en jours"
    : c.weeklyHours
      ? `${String(Number(c.weeklyHours)).replace(".", ",")} h par semaine`
      : null;

/**
 * Durée hebdomadaire à comparer aux heures faites. Passé au forfait en jours, un contrat garde sa durée d'origine (elle sert à
 * convertir le salaire), mais il n'a plus d'heures dues par semaine : null, comme une durée inconnue (C02-214).
 */
export const dueWeeklyHours = (
  c: { weeklyHours: string | null; timeMeasure?: string | null } | null | undefined,
): string | null => (!c || c.timeMeasure === "jours" ? null : c.weeklyHours);
