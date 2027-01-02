/**
 * Écran « À faire maintenant » de la tablette HACCP (v0.383, lot A) : la liste des tâches HACCP du jour, dans l'ordre
 * où l'équipe doit les faire, calculée à partir du paramétrage (heures des relevés, plan de nettoyage, listes de contrôle,
 * livraisons attendues) et de ce qui est déjà enregistré. Fonctions pures : aucune lecture de base ici.
 */
import { HACCP_DAY_CUTOFF_HOUR } from "./service-time";
import { whyFor, type WhyText } from "./why";

export type NowKind = "releve" | "nettoyage" | "liste" | "reception";
/** en_retard : l'heure limite est passée · maintenant : à faire dans l'heure (ou sans heure) · plus_tard : plus tard dans la journée. */
export type NowState = "en_retard" | "maintenant" | "plus_tard";

export type NowTask = {
  /** Clé stable dans la journée (rappel envoyé une seule fois par tâche). */
  key: string;
  kind: NowKind;
  title: string;
  detail: string | null;
  dueBy: string | null;
  state: NowState;
  href: string;
  /** Poste de nettoyage : validable en un geste depuis l'écran. */
  cleaningTaskId?: string;
  /** Contrôles que la tâche représente quand il y en a plusieurs : un par équipement d'une tournée, un par livraison. */
  count?: number;
  why: WhyText;
};

/** Minutes avant l'heure limite à partir desquelles une tâche passe « maintenant ». */
export const SOON_MINUTES = 60;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isHHMM = (s: string) => HHMM.test(s);
/** Minutes dans la journée de service : 00:30 (avant 4 h) vient après 23:30, comme « 24:30 » (service-day.ts). */
export const toMinutes = (s: string) => {
  const h = Number(s.slice(0, 2));
  return (h < HACCP_DAY_CUTOFF_HOUR ? h + 24 : h) * 60 + Number(s.slice(3, 5));
};

/** Heures des tournées par défaut, selon le nombre de relevés par jour : avant le service de midi, puis du soir. */
export const DEFAULT_READING_TIMES: Record<number, string[]> = {
  1: ["11:00"],
  2: ["11:00", "19:00"],
  3: ["09:00", "14:00", "19:00"],
  4: ["09:00", "12:00", "16:00", "20:00"],
};

/**
 * Nettoie une saisie d'heures : format HH:MM, sans doublon, 4 au plus, dans l'ordre de la journée de service. C01-101 : une
 * tournée de fermeture à 1 h passait avant celle de 11 h ; le relevé du matin couvrait la nuit et restait « en retard ».
 */
export function normalizeTimes(times: readonly string[]): string[] {
  return [...new Set(times.map((t) => t.trim()).filter(isHHMM))]
    .sort((a, b) => toMinutes(a) - toMinutes(b))
    .slice(0, 4);
}

/**
 * Heures des relevés d'un équipement : les heures réglées pour l'établissement si elles suffisent
 * (les N premières pour N relevés par jour), sinon les heures par défaut.
 */
export function readingSlots(configured: readonly string[], perDay: number): string[] {
  const n = Math.min(Math.max(Math.round(perDay), 1), 4);
  const t = normalizeTimes(configured);
  if (t.length >= n) return n === t.length ? t : spread(t, n);
  return DEFAULT_READING_TIMES[n]!;
}

/**
 * Heures réglées qui ne servent pas comme on le croit : trop peu pour un équipement (il garde celles d'ALTAIR), ou une heure
 * de trop qu'aucun équipement ne demande (C07-205). Affiché aussi sous les cases, tant que c'est vrai.
 */
export function avisHeures(reglees: readonly string[], relevesParJour: readonly number[]): string | null {
  const heures = normalizeTimes(reglees);
  if (!heures.length || !relevesParJour.length) return null;
  const besoin = Math.min(Math.max(...relevesParJour), 4);
  if (heures.length < besoin)
    return `un équipement demande ${besoin} relevés par jour : sans ${besoin} heures ici, les siens restent à ${DEFAULT_READING_TIMES[besoin]!.map(heure).join(", ")}.`;
  const servies = new Set(relevesParJour.flatMap((n) => readingSlots(heures, n)));
  const inutiles = heures.filter((h) => !servies.has(h)).map(heure);
  if (!inutiles.length) return null;
  return `aucun relevé n'est demandé à ${inutiles.join(" ni à ")}. Le nombre de relevés par jour se change dans Équipements.`;
}

/**
 * Réponse à l'enregistrement des heures (C07-177) : trop peu d'heures pour les équipements suivis, ALTAIR reprend les
 * siennes (readingSlots). « Enregistré. » seul laissait croire que l'heure saisie comptait.
 */
export function messageHeures(
  saisies: readonly string[],
  relevesParJour: readonly number[],
  /** Changement en cours de journée : les heures d'avant et l'heure qu'il est. */
  jour?: { avant: readonly string[]; nowHHMM: string },
): string {
  const besoin = Math.min(Math.max(1, ...relevesParJour), 4);
  if (!normalizeTimes(saisies).length)
    return `Enregistré. Sans heure choisie, les relevés restent à ${DEFAULT_READING_TIMES[besoin]!.map(heure).join(", ")}.`;
  const avis = avisHeures(saisies, relevesParJour);
  if (avis) return `Enregistré, mais ${avis}`;
  const passees = jour ? heuresPassees(saisies, relevesParJour, jour) : [];
  if (!passees.length) return "Enregistré.";
  return `Enregistré, valable dès aujourd'hui. ${passees.map(heure).join(" et ")} : c'est déjà passé, un relevé pas encore fait s'affiche en retard.`;
}

/**
 * Heures nouvelles, demandées à un équipement et déjà passées ce jour (C07-308) : l'équipe voyait « en retard », et le
 * responsable recevait un rappel, aussitôt après un « Enregistré. » qui ne disait pas que le changement valait le jour même.
 */
function heuresPassees(
  saisies: readonly string[],
  relevesParJour: readonly number[],
  { avant, nowHHMM }: { avant: readonly string[]; nowHHMM: string },
): string[] {
  const tournees = (l: readonly string[]) => new Set(relevesParJour.flatMap((n) => readingSlots(l, n)));
  const anciennes = tournees(avant);
  return [...tournees(saisies)]
    .filter((t) => !anciennes.has(t) && toMinutes(t) <= toMinutes(nowHHMM))
    .sort((a, b) => toMinutes(a) - toMinutes(b));
}

/** Choisit n heures réparties dans la liste (la première et la dernière d'abord). */
function spread(t: string[], n: number): string[] {
  if (n === 1) return [t[0]!];
  return Array.from({ length: n }, (_, i) => t[Math.round((i * (t.length - 1)) / (n - 1))]!);
}

/**
 * Tournées du jour encore à faire (C01-212). Un relevé couvre la dernière tournée commencée (une heure avant son heure
 * limite) ; s'il n'y en a pas, la première à venir. Avant, le premier relevé couvrait toujours la première tournée : celle
 * de 11 h oubliée, le relevé de 19 h laissait « 19 h 00 en retard », avec un rappel aux responsables pour un relevé fait.
 */
export function openSlots(slots: readonly string[], count: number, readTimes?: readonly string[]): string[] {
  if (!readTimes) return slots.slice(count);
  const left = [...slots];
  for (const at of [...readTimes].sort((a, b) => toMinutes(a) - toMinutes(b))) {
    const started = left.filter((t) => toMinutes(t) - SOON_MINUTES <= toMinutes(at)).length;
    left.splice(Math.max(started - 1, 0), 1);
  }
  return left;
}

export function taskState(dueBy: string | null, nowHHMM: string, soon = SOON_MINUTES): NowState {
  if (!dueBy) return "maintenant";
  const d = toMinutes(dueBy),
    n = toMinutes(nowHHMM);
  if (n >= d) return "en_retard";
  return d - n <= soon ? "maintenant" : "plus_tard";
}

/**
 * `since` (audit nouveau membre, 21/12/2026) : heure de création HH:MM quand l'élément a été créé aujourd'hui, sinon absent.
 * Une heure limite déjà passée au moment de la création n'est pas due ce jour-là : un frigo ou un plan de nettoyage ajouté
 * à 20 h n'est plus « en retard » pour la tournée de 11 h ni le nettoyage de 15 h.
 */
export type NowEquipment = {
  id: string;
  name: string;
  kind: string;
  perDay: number;
  todayCount: number;
  /** Heures de service (HH:MM) des relevés du jour. Absentes : les premières tournées sont couvertes d'abord. */
  readTimes?: readonly string[];
  since?: string | null;
};
export type NowCleaning = {
  id: string;
  name: string;
  zone: string;
  dueBy: string | null;
  method: string | null;
  since?: string | null;
  /** Second passage du jour (après le service du soir) : le midi est déjà fait. */
  evening?: boolean;
};
export type NowChecklist = {
  id: string;
  name: string;
  dueBy: string | null;
  doneToday: boolean;
  since?: string | null;
};

/** Vrai si l'heure limite était déjà passée quand l'élément a été créé aujourd'hui. */
export const dueBeforeCreation = (dueBy: string | null, since: string | null | undefined) =>
  !!since && !!dueBy && toMinutes(dueBy) <= toMinutes(since);
export type NowInput = {
  nowHHMM: string;
  query: string;
  readingTimes: readonly string[];
  equipment: readonly NowEquipment[];
  /** Postes de nettoyage dus aujourd'hui et pas encore faits. */
  cleaning: readonly NowCleaning[];
  checklists: readonly NowChecklist[];
  deliveries: { expected: number; controlled: number };
  /** Heure limite des tâches sans heure (H-20) : réglée dans Heures et jours, sinon DEFAULT_DUE_BY. */
  defaultDueBy?: string | null;
};

/** H-20 (audit HACCP v0.429) : plus de « Dès que possible » toute la journée. Le nettoyage et les listes sans heure sont dus avant 15 h (après le service de midi). */
export const DEFAULT_DUE_BY = "15:00";
const OPENING_DUE_BY = "11:00";
const CLOSING_DUE_BY = "23:30";
/** Une heure limite réglée avant 18 h vise le passage du midi. */
const EVENING_FROM = "18:00";

/**
 * Heure limite effective d'une tâche : la sienne si elle est réglée ; sinon une liste « ouverture » avant 11 h, une tâche
 * « fermeture » avant 23 h 30, et le reste à l'heure par défaut de l'établissement.
 */
export function effectiveDueBy(dueBy: string | null | undefined, name: string, fallback?: string | null): string {
  if (dueBy && isHHMM(dueBy)) return dueBy;
  const n = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/\bouverture\b|\bmise en place\b/.test(n)) return OPENING_DUE_BY;
  if (/\bfermeture\b|\bfin de service\b|\bsoir\b/.test(n)) return CLOSING_DUE_BY;
  return fallback && isHHMM(fallback) ? fallback : DEFAULT_DUE_BY;
}

/**
 * C01-100 : le passage du soir est dû à la fermeture. Il reprenait l'heure du midi (15 h) : « en retard » dès 17 h, avec un
 * rappel aux responsables, alors que le service du soir n'avait pas commencé.
 */
export const cleaningDueBy = (c: Pick<NowCleaning, "dueBy" | "name" | "evening">, fallback?: string | null): string =>
  c.evening
    ? c.dueBy && isHHMM(c.dueBy) && toMinutes(c.dueBy) > toMinutes(EVENING_FROM)
      ? c.dueBy
      : CLOSING_DUE_BY
    : effectiveDueBy(c.dueBy, c.name, fallback);

/**
 * Tâches du jour restant à faire, dans l'ordre : en retard d'abord (la plus ancienne en premier), puis maintenant,
 * puis plus tard, chacune par heure limite. Une tournée de relevés regroupe tous les équipements de la même heure :
 * chaque relevé du jour couvre une tournée (`openSlots`).
 */
export function buildNowList(i: NowInput): NowTask[] {
  const out: NowTask[] = [];
  const slots = new Map<string, NowEquipment[]>();
  for (const e of i.equipment) {
    const due = readingSlots(i.readingTimes, e.perDay).filter((t) => !dueBeforeCreation(t, e.since));
    for (const t of openSlots(due, e.todayCount, e.readTimes)) slots.set(t, [...(slots.get(t) ?? []), e]);
  }
  for (const [t, list] of slots) {
    out.push({
      key: `releve:${t}`,
      kind: "releve",
      title: `Températures ${heure(t)}`,
      detail: list.map((e) => e.name).join(", "),
      dueBy: t,
      state: taskState(t, i.nowHHMM),
      href: `/haccp/releves${i.query}`,
      count: list.length,
      why: whyFor(
        "releve",
        list.map((e) => e.kind),
      ),
    });
  }
  for (const c of i.cleaning) {
    const due = cleaningDueBy(c, i.defaultDueBy);
    if (dueBeforeCreation(due, c.since)) continue;
    out.push({
      // Clé à part : un rappel du midi ne fait pas taire celui du soir.
      key: `nettoyage:${c.id}${c.evening ? ":soir" : ""}`,
      kind: "nettoyage",
      title: c.name,
      detail: c.zone || null,
      dueBy: due,
      state: taskState(due, i.nowHHMM),
      href: `/haccp/nettoyage${i.query}`,
      cleaningTaskId: c.id,
      why: whyFor("nettoyage"),
    });
  }
  for (const l of i.checklists) {
    if (l.doneToday) continue;
    const due = effectiveDueBy(l.dueBy, l.name, i.defaultDueBy);
    if (dueBeforeCreation(due, l.since)) continue;
    out.push({
      key: `liste:${l.id}`,
      kind: "liste",
      title: l.name,
      detail: null,
      dueBy: due,
      state: taskState(due, i.nowHHMM),
      href: `/haccp/checklists/${l.id}${i.query}`,
      why: whyFor("liste"),
    });
  }
  const left = i.deliveries.expected - i.deliveries.controlled;
  if (left > 0) {
    // Pas d'heure de livraison connue : à faire à l'arrivée du livreur, jamais « en retard ».
    out.push({
      key: "reception",
      kind: "reception",
      title: left > 1 ? `${left} livraisons à contrôler` : "Livraison à contrôler",
      detail: null,
      dueBy: null,
      state: "maintenant",
      href: `/haccp/receptions/nouvelle${i.query}`,
      count: left,
      why: whyFor("reception"),
    });
  }
  const rank: Record<NowState, number> = { en_retard: 0, maintenant: 1, plus_tard: 2 };
  return out.sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      (a.dueBy ? toMinutes(a.dueBy) : 9999) - (b.dueBy ? toMinutes(b.dueBy) : 9999) ||
      a.title.localeCompare(b.title, "fr"),
  );
}

/** Contrôles que ces tâches représentent, dans la même unité que ceux déjà faits (chaque relevé compte). */
export const controlsIn = (tasks: readonly NowTask[]): number => tasks.reduce((n, t) => n + (t.count ?? 1), 0);

/**
 * Bandeau du HACCP du jour. L'accueil compte des contrôles (un par frigo), cette page des tâches : « 21 » d'un côté et
 * « 17 » de l'autre pour le même retard. Les deux nombres se lisent ici (audit 360°, C08-237).
 */
export function lateBanner(tasks: readonly NowTask[]): string {
  const late = tasks.filter((t) => t.state === "en_retard");
  const controls = controlsIn(late);
  const text = late.length === 1 ? "1 tâche en retard" : `${late.length} tâches en retard`;
  return controls > late.length ? `${text}, soit ${controls} contrôles` : text;
}

/**
 * Dernier moment de la journée HACCP pour un rappel, 20 minutes avant 4 h (le planificateur passe tous les quarts d'heure).
 * C07-202 : fermeture à 2 h 30 et « me prévenir 2 heures après » tombaient après 4 h ; la journée changeait, rien ne partait.
 */
const DERNIER_RAPPEL = (24 + HACCP_DAY_CUTOFF_HOUR) * 60 - 20;

/** Tâches à rappeler au responsable : heure limite dépassée d'au moins `afterMinutes`, ou journée qui se termine. */
export function tasksToAlert(tasks: readonly NowTask[], nowHHMM: string, afterMinutes: number | null): NowTask[] {
  if (afterMinutes === null) return [];
  const n = toMinutes(nowHHMM);
  return tasks.filter(
    (t) => t.state === "en_retard" && t.dueBy && n >= Math.min(toMinutes(t.dueBy) + afterMinutes, DERNIER_RAPPEL),
  );
}

/** « 11 h 00 » → texte de l'heure limite affiché à l'équipe. */
/** « 15:00 » → « 15 h 00 » avec espaces insécables : l'heure ne se coupe jamais en fin de ligne (HX-29). */
export const heure = (hhmm: string) => hhmm.replace(":", "\u00a0h\u00a0");

export function dueLabel(t: Pick<NowTask, "dueBy" | "state">, nowHHMM: string): string {
  if (!t.dueBy) return t.state === "maintenant" ? "Dès que possible" : "";
  const h = heure(t.dueBy);
  if (t.state !== "en_retard") return `Avant ${h}`;
  const late = toMinutes(nowHHMM) - toMinutes(t.dueBy);
  return late > 0 && late < 60 ? `${h} · retard ${late} min` : `${h} · en retard`;
}

/**
 * Bandeau du haut quand rien n'est en retard ni dû dans l'heure (HX-21, audit v0.610) : le vert « Tout est fait » est
 * réservé à la journée terminée. Avec des tâches à faire plus tard, bandeau neutre « Rien d'urgent » et le nombre de
 * tâches restantes (avant, un « Rien à faire maintenant » vert s'affichait au-dessus de tuiles « À faire »).
 */
export function calmBanner(tasks: readonly Pick<NowTask, "dueBy" | "state">[]): {
  tone: "fait" | "neutre";
  title: string;
  hint: string | null;
} {
  if (!tasks.length) return { tone: "fait", title: "Tout est fait", hint: null };
  const first = tasks[0]!;
  const n = tasks.length;
  return {
    tone: "neutre",
    title: "Rien d'urgent",
    hint: `${n} tâche${n > 1 ? "s" : ""} à faire${first.dueBy ? ` · la première avant ${heure(first.dueBy)}` : ""}`,
  };
}
