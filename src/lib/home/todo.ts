/**
 * Accueil « À faire » (v0.448) : les tâches de la direction, rangées par importance. Fonctions pures, sans base :
 * chaque module fournit ses alertes déjà calculées (RH « À surveiller », HACCP « À faire maintenant », Achats, avis),
 * ce module les range, estime leur durée et garde celles qui tiennent dans le temps libre choisi.
 *
 * Règle de priorité, dans l'ordre :
 *  1. niveau : « Urgent » (la santé, la loi ou de l'argent en jeu) > « Cette semaine » (une échéance arrive) > « Quand vous avez le temps » ;
 *  2. date : la plus proche d'abord (une tâche sans date passe après celles qui en ont une) ;
 *  3. montant : le plus gros d'abord.
 * Rien n'est coché à la main : une tâche disparaît d'elle-même quand la donnée qui la crée est réglée.
 */
import { toDecimal } from "@/lib/finance";
import type { WatchItem } from "@/lib/team/rh";
import type { NowTask } from "@/lib/haccp/now";
import { nombre } from "@/lib/format/nombre";
import { STRENGTH_RANK, strengthOfTitle } from "@/lib/haccp/recalls";
import { pluriel } from "@/lib/format/pluriel";
import { addDaysIso } from "@/lib/reports/period";
import { trainingObligationMet, type PersonnelStatus } from "@/lib/haccp/personnel";

/** « jour » (C08-264) : ce qui s'arrête avant ce soir. Un relevé « avant 11:00 » se lisait sous « Cette semaine ». */
export type TodoLevel = "urgent" | "jour" | "semaine" | "temps";
export type TodoModule = "haccp" | "rh" | "achats" | "marketing" | "finance" | "administratif";

export const TODO_MODULE_LABEL: Record<TodoModule, string> = {
  haccp: "HACCP",
  rh: "RH & Planning",
  achats: "Achats",
  finance: "Finance",
  administratif: "Administratif",
  marketing: "Marketing",
};

export const LEVELS: readonly { code: TodoLevel; label: string; hint: string | null }[] = [
  { code: "urgent", label: "Urgent", hint: "la santé, la loi ou de l'argent en jeu" },
  { code: "jour", label: "Avant ce soir", hint: "contrôles et livraisons" },
  { code: "semaine", label: "Cette semaine", hint: "une échéance arrive" },
  { code: "temps", label: "Quand vous avez le temps", hint: null },
];

export interface TodoTask {
  /** Clé stable (sert de clé React et de repère dans les tests). */
  key: string;
  module: TodoModule;
  level: TodoLevel;
  title: string;
  detail: string;
  /** Échéance ISO (AAAA-MM-JJ), null si la tâche n'en a pas. */
  date: string | null;
  /** Heure limite du jour (« 11:00 ») : à échéance égale, la plus proche d'abord (C08-264). */
  hour?: string | null;
  /** Montant en euros (chaîne décimale, jamais un flottant), pour départager deux tâches de même niveau et même date. */
  amount: string | null;
  /** Durée estimée en minutes : un repère fixé par type de tâche, pas une mesure. */
  minutes: number;
  href: string;
  action: string;
  /** Établissement de la tâche quand le compte en a plusieurs : sert à regrouper la même tâche (UX-28). */
  place?: string;
  /** Danger pour un client ou délai légal compté en heures : avant toute autre tâche urgente, à tout moment de la journée. */
  first?: boolean;
  /** Titre qui porte un nombre (« 5 nettoyages ») : la même tâche ailleurs s'y ajoute, au lieu de garder le premier nombre. */
  tally?: { key: string; n: number; one: string; many: string; end: string };
  /** Nombre de gestes séparés (contrôles, réservations…) : une tâche longue peut alors se commencer. À défaut, `tally.n`. */
  parts?: number;
  /** Durée entière quand le temps choisi ne permet que de la commencer : `minutes` est alors ce qui y tient. */
  whole?: number;
}

export const tallyTitle = (t: NonNullable<TodoTask["tally"]>, n = t.n) =>
  `${n > 1 ? `${n} ${t.many[0]!.toLowerCase()}${t.many.slice(1)}` : t.one}${t.end}`;

/** En dessous, commencer une longue tâche ne sert à rien. */
const WORTH_STARTING = 5;
const partsOf = (t: TodoTask) => t.parts ?? t.tally?.n ?? 1;

/**
 * Le restaurant d'abord (C08-245) : à la fin d'un détail long (« 12 salariés sans visite à jour (…) · Café Démo »), il était coupé
 * au téléphone et rien ne disait où agir.
 */
function placeFirst(t: TodoTask): TodoTask {
  const end = ` · ${t.place}`;
  return t.detail.endsWith(end) ? { ...t, detail: `${t.place} · ${t.detail.slice(0, -end.length)}` } : t;
}

/**
 * Une même tâche dans plusieurs établissements (audit UX lot 4, UX-28 : « CP N-1 à solder » × 15 restaurants) devient une
 * seule ligne : « Brasserie Démo, Café Démo (2) », durées additionnées, échéance la plus proche, lien du premier.
 */
export function groupAcrossPlaces(tasks: readonly TodoTask[]): TodoTask[] {
  const groups = new Map<string, TodoTask[]>();
  const out: (TodoTask | string)[] = [];
  for (const t of tasks) {
    if (!t.place) {
      out.push(t);
      continue;
    }
    const k = `${t.module}|${t.level}|${t.tally?.key ?? t.title}`;
    if (!groups.has(k)) {
      groups.set(k, []);
      out.push(k);
    }
    groups.get(k)!.push(t);
  }
  return out.map((x) => {
    if (typeof x !== "string") return x;
    const list = groups.get(x)!;
    if (list.length === 1) return placeFirst(list[0]!);
    const counts = new Map<string, number>();
    for (const t of list) counts.set(t.place!, (counts.get(t.place!) ?? 0) + 1);
    const first = list[0]!;
    return {
      ...first,
      key: `${first.key}-groupe`,
      place: undefined,
      tally: undefined,
      title: first.tally
        ? tallyTitle(
            first.tally,
            list.reduce((n, t) => n + (t.tally?.n ?? 1), 0),
          )
        : first.title,
      detail: [...counts].map(([name, n]) => (n > 1 ? `${name} (${n})` : name)).join(", "),
      date:
        list
          .map((t) => t.date)
          .filter((d): d is string => !!d)
          .sort()[0] ?? null,
      hour: list.flatMap((t) => t.hour ?? []).sort()[0] ?? null,
      minutes: list.reduce((n, t) => n + t.minutes, 0),
      parts: list.reduce((n, t) => n + partsOf(t), 0),
    };
  });
}

const LEVEL_RANK: Record<TodoLevel, number> = { urgent: 0, jour: 1, semaine: 2, temps: 3 };

/**
 * Moment de la journée (UX-35, v0.496) : à niveau égal, les modules utiles à ce moment passent devant. Règles fixes,
 * affichées sur l'accueil, sans IA : rien n'est masqué, seul l'ordre change, et « Urgent » reste toujours en tête.
 *  - avant 11 h : réceptions et relevés du matin (Achats, HACCP) ;
 *  - 11 h-15 h et 18 h-23 h : le service (HACCP, équipe) ;
 *  - 15 h-18 h, après 23 h et avant 5 h : le bureau (équipe, finance).
 */
export interface DayMoment {
  code: "matin" | "midi" | "apres-midi" | "soir" | "bureau";
  label: string;
  order: readonly TodoModule[];
}

const MODULE_WORDS: Record<TodoModule, string> = {
  haccp: "HACCP",
  rh: "équipe",
  achats: "achats",
  finance: "finance",
  administratif: "administratif",
  marketing: "marketing",
};

/**
 * Phrase sous « À faire » : les urgences passent avant l'ordre du moment, la phrase le dit (C08-201). Elle ne nomme que des
 * modules présents dans la liste : un restaurant qui n'a que l'Achats lisait « équipe et finance d'abord » (C08-229).
 */
export function momentText(
  m: DayMoment,
  urgent: boolean,
  tasks: readonly Pick<TodoTask, "module" | "level">[],
): string {
  const listed = m.order.filter((x) => tasks.some((t) => t.level !== "urgent" && t.module === x));
  const [start, usual] = m.label.replace(/ d'abord$/, "").split(" : ") as [string, string];
  const head = m.order.slice(0, 2);
  const first = head.every((x) => listed.includes(x))
    ? usual
    : head.find((x) => listed.includes(x))
      ? usual.split(" et ")[head.findIndex((x) => listed.includes(x))]!
      : MODULE_WORDS[listed[0] ?? head[0]!];
  return urgent ? `Urgences, puis ${first}` : `${start} : ${first} d'abord`;
}

const SERVICE_ORDER: readonly TodoModule[] = ["haccp", "rh", "achats", "administratif", "marketing", "finance"];
const OFFICE_ORDER: readonly TodoModule[] = ["rh", "finance", "administratif", "achats", "haccp", "marketing"];

/** Heure de Paris (0-23) d'un instant. */
export const parisHourOf = (now: Date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" })
      .formatToParts(now)
      .find((p) => p.type === "hour")?.value ?? 0,
  );

export function dayMoment(hour: number): DayMoment {
  if (hour >= 5 && hour < 11)
    return {
      code: "matin",
      label: "Trié pour le matin : réceptions et relevés d'abord",
      order: ["achats", "haccp", "rh", "administratif", "marketing", "finance"],
    };
  if (hour >= 11 && hour < 15)
    return { code: "midi", label: "Trié pour le service du midi : HACCP et équipe d'abord", order: SERVICE_ORDER };
  if (hour >= 15 && hour < 18)
    return { code: "apres-midi", label: "Trié pour l'après-midi : équipe et finance d'abord", order: OFFICE_ORDER };
  if (hour >= 18 && hour < 23)
    return { code: "soir", label: "Trié pour le service du soir : HACCP et équipe d'abord", order: SERVICE_ORDER };
  return { code: "bureau", label: "Trié pour le travail de bureau : équipe et finance d'abord", order: OFFICE_ORDER };
}

/**
 * Range les tâches : niveau, puis (si un moment est donné) module utile à ce moment, puis date et heure les plus proches,
 * puis plus gros montant, puis titre (ordre stable).
 */
export function rankTodos(tasks: readonly TodoTask[], moment?: DayMoment): TodoTask[] {
  // Dans « Urgent », l'ordre est le même toute la journée : un relevé de température en retard passe avant un planning,
  // même l'après-midi (C08-153).
  const rank = (t: TodoTask) => (moment ? (t.level === "urgent" ? SERVICE_ORDER : moment.order).indexOf(t.module) : 0);
  return [...tasks].sort(
    (a, b) =>
      LEVEL_RANK[a.level] - LEVEL_RANK[b.level] ||
      Number(!!b.first) - Number(!!a.first) ||
      rank(a) - rank(b) ||
      (a.date ?? "9999-99-99").localeCompare(b.date ?? "9999-99-99") ||
      (a.hour ?? "99:99").localeCompare(b.hour ?? "99:99") ||
      toDecimal(b.amount ?? "0").comparedTo(toDecimal(a.amount ?? "0")) ||
      a.title.localeCompare(b.title, "fr"),
  );
}

/** Le moment de la journée a-t-il départagé des tâches ? Les urgences ont leur ordre fixe et ne comptent pas. */
export const sortedByMoment = (tasks: readonly TodoTask[]) => {
  const rest = tasks.filter((t) => t.level !== "urgent");
  return rest.some((t) => rest.some((o) => o.level === t.level && o.module !== t.module));
};

/**
 * Formation à l'hygiène (C08-162) : une personne formée par restaurant est obligatoire. HACCP l'affichait en rouge, l'accueil
 * n'en disait rien. Un recyclage n'a pas de durée légale : il se rappelle à la date choisie par le restaurant.
 */
export function fromHygieneTraining(
  s: Pick<PersonnelStatus, "staff" | "trained" | "renewals">,
  o: { establishmentId: string; place: string | null },
): TodoTask[] {
  const past = s.renewals.filter((r) => r.state === "rappel_depasse");
  const missing = s.staff > 0 && !trainingObligationMet(s);
  if (!missing && !past.length) return [];
  const what = missing
    ? "obligatoire : une personne formée par restaurant"
    : past
        .slice(0, 2)
        .map((r) => r.name)
        .join(", ") + (past.length > 2 ? "…" : "");
  return [
    {
      key: `haccp-formation-${o.establishmentId}`,
      module: "haccp",
      level: "semaine",
      title: missing ? "Personne n'est formé à l'hygiène" : "Formation à l'hygiène à renouveler",
      detail: [what, o.place].filter(Boolean).join(" · "),
      date: missing ? null : past.map((r) => r.validUntil).sort()[0]!,
      amount: null,
      minutes: 10,
      href: `/haccp/personnel?e=${o.establishmentId}`,
      action: missing ? "Régler" : "Prévoir",
      ...(o.place ? { place: o.place } : {}),
    },
  ];
}

/** Choix « J'ai … » de l'accueil, en minutes ; null = tout afficher. */
export const TIME_CHOICES: readonly { minutes: number | null; label: string }[] = [
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 h" },
  { minutes: null, label: "Tout" },
];
/** Lit le paramètre « temps » de l'adresse ; une valeur inconnue revient à « Tout ». */
export function parseTimeChoice(raw: unknown): number | null {
  const n = typeof raw === "string" ? Number(raw) : NaN;
  return TIME_CHOICES.some((c) => c.minutes === n) ? n : null;
}

/**
 * Les tâches les plus importantes qui tiennent dans `budget` minutes, dans l'ordre de priorité. Une tâche trop longue
 * est sautée et la suivante essayée. Si même la première ne tient pas, elle est montrée seule : on ne laisse pas l'écran vide.
 * Une tâche urgente ou du jour faite de plusieurs gestes n'est pas sautée mais commencée : « 21 contrôles en retard » (42 min)
 * disparaissait de « J'ai 15 min » au profit d'une tâche de moindre importance (C08-239).
 */
export function fitInTime(
  ranked: readonly TodoTask[],
  budget: number | null,
): { shown: TodoTask[]; hidden: number; hiddenUrgent: number } {
  if (budget === null) return { shown: [...ranked], hidden: 0, hiddenUrgent: 0 };
  const shown: TodoTask[] = [];
  let left = budget;
  for (const t of ranked)
    if (t.minutes <= left) {
      shown.push(t);
      left -= t.minutes;
    } else if (
      (t.level === "urgent" || t.level === "jour") &&
      left >= WORTH_STARTING &&
      partsOf(t) > 1 &&
      Math.ceil(t.minutes / partsOf(t)) <= left
    ) {
      shown.push({ ...t, minutes: left, whole: t.minutes });
      left = 0;
    }
  if (!shown.length && ranked.length) shown.push(ranked[0]!);
  const urgent = (list: readonly TodoTask[]) => list.filter((t) => t.level === "urgent").length;
  return { shown, hidden: ranked.length - shown.length, hiddenUrgent: urgent(ranked) - urgent(shown) };
}

/** « 13 autres tâches, dont 3 urgentes, quand vous aurez plus de temps » : une tâche urgente écartée se dit (C08-154). */
export function laterText(hidden: number, urgent: number): string {
  const what = hidden > 1 ? `${hidden} autres tâches` : urgent ? "1 autre tâche urgente" : "1 autre tâche";
  const which = hidden < 2 || !urgent ? "" : urgent === hidden ? " urgentes" : `, dont ${pluriel(urgent, "urgente")},`;
  return `${what}${which} quand vous aurez plus de temps`;
}

export const totalMinutes = (tasks: readonly TodoTask[]) => tasks.reduce((n, t) => n + t.minutes, 0);

/** « J'ai 15 min » ne sert que si tout ne tient pas dans le plus petit choix : deux tâches de 5 min donnaient quatre boutons sans effet. */
export const offersTimeChoice = (tasks: readonly TodoTask[], time: number | null) =>
  time !== null || (tasks.length > 1 && totalMinutes(tasks) > TIME_CHOICES[0]!.minutes!);

/** « 5 min », « 1 h », « 1 h 15 ». */
export function formatMinutes(m: number): string {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60),
    r = m % 60;
  return r ? `${h} h ${String(r).padStart(2, "0")}` : `${h} h`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${nombre(n)} ${n > 1 ? many : one}`;

/** Tâches montrées d'abord dans un niveau qui peut attendre demain. */
export const TASKS_FIRST = 5;

/**
 * Au-delà de cinq, la suite d'un niveau se déplie d'un toucher : 16 tâches faisaient presque cinq écrans de téléphone (tour 40).
 * L'urgent et le jour même restent toujours entiers, et un repli ne cache jamais une seule tâche.
 */
export function foldTasks<T>(level: TodoLevel, list: readonly T[]): { first: readonly T[]; rest: readonly T[] } {
  return level === "urgent" || level === "jour" || list.length <= TASKS_FIRST + 1
    ? { first: list, rest: [] }
    : { first: list.slice(0, TASKS_FIRST), rest: list.slice(TASKS_FIRST) };
}

/* ── RH : alertes « À surveiller » (src/lib/team/rh.ts) ───────────────────── */

/** Durée estimée par type d'alerte RH (préfixe de la clé). */
const RH_MINUTES: Record<string, number> = {
  essai: 10,
  sejour: 5,
  autorisation: 5,
  cdd: 10,
  dpae: 5,
  entretien: 30,
  visites: 10,
  "cp-n1": 10,
  conge: 10,
  bande: 10,
  signatures: 2,
};
/**
 * Minutes de plus par geste au-delà du premier (C08-241) : douze visites médicales étaient annoncées en 10 min, comme une
 * seule, et trente journées à confirmer en 5 min.
 */
const RH_MORE: Record<string, number> = {
  "visites-retard": 5,
  visites: 5,
  fractionnement: 3,
  "feries-a-verifier": 5,
  "cp-a-confirmer": 3,
  "cp-n1": 3,
  "conge-principal": 3,
  bande: 2,
  signatures: 1,
  "planning-alertes": 1,
  "heures-a-confirmer": 1,
  "absent-pointe": 2,
  "pointages-a-valider": 1,
};
/** Libellé du bouton : ce qu'il y a à faire, pas le nom de la page (« Fiche », « Congés », « Émargement »). Clé entière d'abord. */
const RH_ACTION: Record<string, string> = {
  essai: "Décider",
  sejour: "Vérifier",
  autorisation: "Vérifier",
  cdd: "Préparer",
  retour: "Informer",
  "cp-a-confirmer": "Confirmer",
  "cp-n1": "Planifier",
  "conge-principal": "Planifier",
  bande: "Régler",
  "planning-alertes": "Regarder",
  "heures-a-confirmer": "Confirmer",
  "pointages-a-valider": "Valider",
  accident: "Déclarer",
  visite: "Convoquer",
  dpae: "Déclarer",
  entretien: "Planifier",
  signatures: "Voir",
  visites: "Convoquer",
};

/**
 * Mêmes alertes que le suivi RH, dites sans jargon sur l'accueil (C08-157) : « CP N-1 » et « Bande d'heures ≠ 0 » ne parlent
 * qu'à la paie, et « rien n'est bloqué » contredisait « Urgent ».
 */
const RH_PLAIN: Record<string, (i: WatchItem) => Partial<Pick<WatchItem, "title" | "detail">>> = {
  "cp-n1": (i) => ({ title: i.title.replace(/^CP N-1 /, "Congés de l'an dernier ") }),
  bande: () => ({ title: "Compteurs d'heures à solder au 31/12" }),
  "planning-alertes": (i) => ({
    title: "Alertes sur le planning de la semaine",
    detail: i.detail.replace(/ : à regarder, rien n'est bloqué$/, ""),
  }),
};

const cut = (re: RegExp, by: string) => (i: WatchItem) => ({ detail: i.detail.replace(re, by) });
/**
 * Alertes RH au détail long, par début de clé (C08-246) : au téléphone, trois lignes seulement se lisent, et la date limite
 * venait après. Qui et pour quand d'abord ; le reste de l'explication est sur la fiche que le bouton ouvre.
 */
const RH_SHORT: Record<string, ReturnType<typeof cut>> = {
  contrat_remis: cut(/ · en poste .* (au plus tard le \S+) : .*$/, " · $1"),
  titre_prefecture: cut(/ · embauche .* (au plus tard le [^\s,]+).*$/, " · demande à envoyer $1"),
  visite_reprise: cut(/ · (retour prévu|de retour) le .* (avant le [^\s,]+), puis .*$/, " · $2"),
  accident: cut(/ : déclaration sur .*$/, " · sous 48 h, si ce n'est pas fait"),
  mi: cut(/ : 45 ans .*$/, " · avant le 31/12"),
  visites: cut(/ : à convoquer .*$/, ""),
  rupture: cut(/, contrat toujours ouvert : .*$/, ", contrat toujours ouvert"),
  retour: cut(/^(Reprise .*?) · nombre de jours .* (avant le \S+)$/, "$2 · $1"),
  cp: cut(/ : reprendre les soldes .*$/, ""),
  fractionnement: cut(/ : 1 ou 2 jours .*$/, ""),
  feries: cut(/ : information écrite .*$/, ""),
};

/** Une alerte RH devient une tâche : rouge = urgent, orange = cette semaine, bleu = quand vous avez le temps. */
export function fromWatchItem(item: WatchItem, suffix = ""): TodoTask {
  const kind = item.key.split("-")[0] === "cp" ? "cp-n1" : item.key.split("-")[0]!;
  const n = item.n ?? 1;
  const said = { ...item, ...RH_SHORT[item.key.split("-")[0]!]?.(item), ...RH_PLAIN[item.key]?.(item) };
  return {
    key: `rh-${item.key}${suffix}`,
    module: "rh",
    level: item.severity === "rouge" ? "urgent" : item.severity === "orange" ? "semaine" : "temps",
    title: said.title,
    detail: said.detail,
    date: item.date ?? null,
    amount: null,
    minutes: (RH_MINUTES[kind] ?? 5) + (n - 1) * (RH_MORE[item.key] ?? 0),
    ...(n > 1 ? { parts: n } : {}),
    href: item.href,
    action: RH_ACTION[item.key] ?? RH_ACTION[kind] ?? item.action,
  };
}

/* ── HACCP : « À faire maintenant » (src/lib/haccp/now.ts) ────────────────── */

const HACCP_MINUTES: Record<NowTask["kind"], number> = { releve: 2, nettoyage: 5, liste: 5, reception: 5 };
const HACCP_LABEL: Record<NowTask["kind"], [string, string]> = {
  releve: ["Relevé de température", "Relevés de température"],
  nettoyage: ["Nettoyage", "Nettoyages"],
  liste: ["Liste de contrôle", "Listes de contrôle"],
  reception: ["Contrôle à réception", "Contrôles à réception"],
};
const HACCP_ACTION: Record<NowTask["kind"], string> = {
  releve: "Relever",
  nettoyage: "Valider",
  liste: "Remplir",
  reception: "Contrôler",
};

/**
 * Tâches HACCP du jour, regroupées par type : « en retard » = urgent (rouge, sécurité des aliments) ; tout le reste dû
 * aujourd'hui = « avant ce soir » (ambre), avec son heure limite. UX-A3 (audit v0.610) : les tâches dues plus tard dans la
 * journée apparaissent aussi, sinon l'accueil disait « Rien à faire » avec 16 tâches HACCP à faire avant 15 h.
 * Une tâche seule garde son détail et son lien.
 */
export function fromHaccpNow(
  tasks: readonly NowTask[],
  today: string,
  opts: {
    establishment?: string | null;
    homeHref: string;
    /** Avant 4 h : contrôles du service de la veille. */ eve?: boolean;
  },
): TodoTask[] {
  const out: TodoTask[] = [];
  for (const state of ["en_retard", "a_faire"] as const) {
    const kinds = new Map<NowTask["kind"], NowTask[]>();
    for (const t of tasks)
      if ((t.state === "en_retard") === (state === "en_retard")) kinds.set(t.kind, [...(kinds.get(t.kind) ?? []), t]);
    for (const [kind, list] of kinds) {
      const one = list.length === 1 ? list[0]! : null;
      const label = HACCP_LABEL[kind];
      const late = state === "en_retard";
      const due =
        list
          .map((t) => t.dueBy)
          .filter(Boolean)
          .sort()[0] ?? null;
      const short = (names: readonly string[]) => names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : "");
      // « Températures 11 h 00 · prévu à 11:00 » disait deux fois l'heure : une tournée nomme ses appareils (C08-164).
      const round = kind === "releve";
      const what = round
        ? short([...new Set(list.flatMap((t) => t.detail?.split(", ") ?? []))])
        : short(list.map((t) => t.title));
      const tally = {
        key: `haccp-${kind}`,
        n: list.length,
        one: label[0],
        many: label[1],
        end: late ? " en retard" : "",
      };
      out.push({
        key: `haccp-${state}-${kind}${opts.establishment ? `-${opts.establishment}` : ""}`,
        module: "haccp",
        level: late ? "urgent" : "jour",
        title: tallyTitle(tally),
        tally,
        // Plusieurs : l'heure et le restaurant d'abord, la liste des noms peut être coupée au téléphone.
        detail: [
          one && !round ? what : null,
          due ? (late ? `prévu ${opts.eve && due >= "04:00" ? "hier " : ""}à ${due}` : `avant ${due}`) : null,
          opts.establishment,
          one && !round ? null : what,
        ]
          .filter(Boolean)
          .join(" · "),
        date: today,
        hour: due,
        amount: null,
        // Une tournée relève chaque appareil : une minute chacun, deux au moins ; le reste se compte par contrôle.
        minutes: list.reduce(
          (n, t) =>
            n +
            (kind === "releve" ? Math.max(HACCP_MINUTES.releve, t.count ?? 1) : HACCP_MINUTES[kind] * (t.count ?? 1)),
          0,
        ),
        href: one ? one.href : opts.homeHref,
        action: HACCP_ACTION[kind],
      });
    }
  }
  return out;
}

/**
 * Papiers attendus jamais déposés (tour 31) : la page Administratif les comptait et l'accueil n'en disait rien. Une seule
 * ligne, sans urgence ; un papier expiré ou à renouveler garde sa propre ligne.
 */
export function fromMissingPapers(
  rows: readonly { id: string; name: string; missing: number }[],
  multi: boolean,
): TodoTask[] {
  return rows
    .filter((r) => r.missing > 0)
    .map((r) => {
      const tally = {
        key: "papiers",
        n: r.missing,
        one: "Papier à déposer",
        many: "Papiers à déposer",
        end: "",
      };
      return {
        key: `papiers-${r.id}`,
        module: "administratif",
        level: "temps",
        title: tallyTitle(tally),
        tally,
        detail: ["demandés lors des contrôles", multi ? r.name : null].filter(Boolean).join(" · "),
        date: null,
        amount: null,
        minutes: Math.min(2 * r.missing, 30),
        href: `/administratif/documents?e=${r.id}&voir=deposer`,
        action: "Déposer",
        ...(multi ? { place: r.name } : {}),
      };
    });
}

/* ── HACCP : rappels de produits et écarts ouverts ─────────────────────────── */

export interface GapRow {
  source: string;
  title: string;
  proposed: boolean;
}

/** Écarts où des aliments peuvent être en danger : urgent. Les autres (relevé oublié, sonde muette…) : cette semaine. */
const FOOD_AT_RISK = new Set([
  "releve_hors_plage",
  "sonde_hors_plage",
  "temperature_produit",
  "refroidissement",
  "date_limite",
  "reception",
  "laboratoire",
]);

/** « Nettoyage non enregistré le 22/12, Nettoyage non enregistré le 23/12… » : la même phrase, avec le nombre de jours. */
function sameGaps(titles: readonly string[]): string[] {
  const groups = new Map<string, Set<string>>();
  for (const t of titles) {
    const base = t.replace(/ le \d\d\/\d\d(\/\d{4})?$/, "");
    groups.set(base, (groups.get(base) ?? new Set()).add(t));
  }
  return [...groups].map(([base, set]) => (set.size > 1 ? `${base} (${set.size} jours)` : [...set][0]!));
}

/**
 * Rappels de produits et écarts encore ouverts d'un restaurant, même un jour de fermeture : l'accueil disait « Rien à faire »
 * avec un produit rappelé en réserve. Une ligne par sorte. Pour qui ne peut pas clore (`manage` faux), un écart déjà expliqué
 * et en attente de validation n'est plus à faire.
 */
export function fromOpenGaps(
  rows: readonly GapRow[],
  o: { establishmentId: string; place: string | null; manage: boolean },
): TodoTask[] {
  const open = o.manage ? rows : rows.filter((r) => !r.proposed);
  // Un rappel étendu à un autre lot a deux écarts ouverts (C01-292) : compté une fois, avec le rapprochement le plus sûr.
  const sujets = new Set<string>();
  const recalls = open
    .filter((r) => r.source === "rappel_produit")
    .sort((a, b) => STRENGTH_RANK[strengthOfTitle(a.title)] - STRENGTH_RANK[strengthOfTitle(b.title)])
    .filter((r) => {
      const sujet = r.title.replace(/^[^:]+ : /, "");
      return !sujets.has(sujet) && !!sujets.add(sujet);
    });
  const sure = recalls.filter((r) => strengthOfTitle(r.title) !== "a_verifier");
  const verify = recalls.filter((r) => strengthOfTitle(r.title) === "a_verifier");
  // Alertes déclarées par l'équipe : un complément rouvre un écart pour le même lot ou le même repas, compté une fois.
  const declared = (source: string) => [
    ...new Map(open.filter((r) => r.source === source).map((r) => [r.title, r])).values(),
  ];
  const lots = declared("rappel_fournisseur"),
    illness = declared("tiac");
  const gaps = open.filter((r) => !["rappel_produit", "rappel_fournisseur", "tiac"].includes(r.source));
  const toValidate = gaps.filter((r) => r.proposed).length;
  const names = (list: readonly GapRow[]) => {
    // « Rappel produit (concerné) : Fromage » : le titre de la tâche dit déjà que c'est un rappel.
    const all = sameGaps(
      list.map((r) => r.title.replace(/^(Rappel (produit|fournisseur)|Suspicion d'intoxication)[^:]*:\s*/, "")),
    );
    return all.slice(0, 2).join(", ") + (all.length > 2 ? "…" : "");
  };
  const task = (
    kind: string,
    list: readonly GapRow[],
    title: { one: string; many: string; end: string },
    rest: Pick<TodoTask, "level" | "href" | "action"> & { first?: boolean; more?: string | null },
  ): TodoTask[] => {
    if (!list.length) return [];
    const { more, ...fields } = rest;
    const tally = { key: `haccp-${kind}`, n: list.length, ...title };
    return [
      {
        ...fields,
        key: `haccp-${kind}-${o.establishmentId}`,
        module: "haccp",
        title: tallyTitle(tally),
        tally,
        // Plusieurs : le restaurant d'abord, la liste des noms peut être coupée au téléphone.
        detail: (list.length > 1 ? [o.place, names(list), more] : [names(list), more, o.place])
          .filter(Boolean)
          .join(" · "),
        date: null,
        amount: null,
        minutes: Math.min(5 * list.length, 30),
        ...(o.place ? { place: o.place } : {}),
      },
    ];
  };
  // L'équipe a déjà dit ce qu'elle a fait du produit : il reste au responsable à lire sa réponse.
  const answered = (list: readonly GapRow[]) => {
    const n = list.filter((r) => r.proposed).length;
    return !n ? null : n === list.length ? "réponse de l'équipe à valider" : `dont ${plural(n, "réponse")} à valider`;
  };
  const recallHref = `/haccp/rappels?e=${o.establishmentId}`;
  const gapsHref = `/haccp/actions-correctives?e=${o.establishmentId}`;
  return [
    ...task(
      "intoxication",
      illness,
      { one: "Suspicion d'intoxication", many: "Suspicions d'intoxication", end: " : ne rien jeter" },
      { level: "urgent", first: true, href: gapsHref, action: "Voir", more: answered(illness) },
    ),
    ...task(
      "lot",
      lots,
      { one: "Lot rappelé", many: "Lots rappelés", end: " : ne pas servir" },
      { level: "urgent", first: true, href: gapsHref, action: "Traiter", more: answered(lots) },
    ),
    ...task(
      "rappel",
      sure,
      { one: "Produit rappelé", many: "Produits rappelés", end: " : ne pas servir" },
      { level: "urgent", first: true, href: recallHref, action: "Traiter", more: answered(sure) },
    ),
    ...task(
      "rappel-a-verifier",
      verify,
      { one: "Rappel de produit", many: "Rappels de produits", end: " à vérifier" },
      { level: "urgent", href: recallHref, action: "Vérifier", more: answered(verify) },
    ),
    ...task(
      "ecarts",
      gaps,
      { one: "Écart d'hygiène", many: "Écarts d'hygiène", end: " à traiter" },
      {
        level: gaps.some((g) => FOOD_AT_RISK.has(g.source)) ? "urgent" : "semaine",
        href: gapsHref,
        action: "Traiter",
        more: toValidate ? `dont ${toValidate} à valider` : null,
      },
    ),
  ];
}

/* ── RH : demandes des salariés ────────────────────────────────────────────── */

/** Demandes d'absence à accepter ou refuser. Le motif n'est jamais écrit sur l'accueil : il peut toucher à la santé. */
export function fromAbsenceRequests(
  rows: readonly { firstName: string; lastName: string; startDate: string; endDate: string }[],
): TodoTask[] {
  if (!rows.length) return [];
  const fr = (iso: string) => iso.split("-").reverse().join("/");
  const name = (r: (typeof rows)[number]) => `${r.firstName} ${r.lastName}`.trim();
  const one = rows.length === 1 ? rows[0]! : null;
  const names = [...new Set(rows.map(name))];
  return [
    {
      key: "rh-demandes-absence",
      module: "rh",
      level: "semaine",
      title: one ? `Demande d'absence : ${name(one)}` : `${rows.length} demandes d'absence à décider`,
      detail: one
        ? one.startDate === one.endDate
          ? `le ${fr(one.startDate)}`
          : `du ${fr(one.startDate)} au ${fr(one.endDate)}`
        : names.slice(0, 3).join(", ") + (names.length > 3 ? "…" : ""),
      date: rows.map((r) => r.startDate).sort()[0]!,
      amount: null,
      minutes: 2 * rows.length,
      href: "/equipe/demandes",
      action: "Répondre",
    },
  ];
}

/** « du 04/01 » : la semaine se reconnaît à son lundi. */
export const dayMonth = (iso: string) => iso.slice(5).split("-").reverse().join("/");

/**
 * Planning pas encore publié : l'équipe ne voit pas ses horaires. Urgent si la semaine a déjà commencé ou commence demain
 * (C08-262), sinon à faire avant son lundi.
 */
export function fromWeekToPublish(
  w: { establishmentId: string; weekStart: string; empty: boolean },
  today: string,
  place: string | null,
): TodoTask {
  const started = w.weekStart <= today;
  const tomorrow = w.weekStart === addDaysIso(today, 1);
  return {
    key: `rh-planning-${w.establishmentId}-${w.weekStart}`,
    module: "rh",
    level: started || tomorrow ? "urgent" : "semaine",
    title: `${w.empty ? "Préparer" : "Publier"} le planning du ${dayMonth(w.weekStart)}`,
    detail: [
      started
        ? w.empty
          ? "semaine commencée, aucun horaire posé"
          : "semaine commencée, l'équipe ne voit pas ses horaires"
        : `${tomorrow ? "commence demain, " : ""}${w.empty ? "aucun horaire posé" : "l'équipe ne voit pas encore ses horaires"}`,
      place,
    ]
      .filter(Boolean)
      .join(" · "),
    date: w.weekStart,
    amount: null,
    minutes: w.empty ? 30 : 5,
    href: `/planning?e=${w.establishmentId}&semaine=${w.weekStart}`,
    action: w.empty ? "Préparer" : "Publier",
    ...(place ? { place } : {}),
  };
}

/** Départs ou arrivées non pointés et pointages faits sans réseau : tant qu'ils restent, les heures de la paie sont fausses. */
export function fromClockToFix(
  c: {
    establishmentId: string;
    missing: number;
    arrivals: number;
    offline: number;
    day: string;
    names: readonly string[];
  },
  place: string | null,
): TodoTask {
  const n = c.missing + c.arrivals + c.offline;
  const [one, many] =
    n === c.missing
      ? ["Départ non pointé", "Départs non pointés"]
      : n === c.arrivals
        ? ["Arrivée non pointée", "Arrivées non pointées"]
        : n === c.offline
          ? ["Pointage sans réseau à accepter", "Pointages sans réseau à accepter"]
          : ["Pointage à corriger", "Pointages à corriger"];
  const tally = { key: `rh-pointages-${one}`, n, one: one!, many: many!, end: "" };
  return {
    key: `rh-pointages-${c.establishmentId}`,
    module: "rh",
    level: "semaine",
    title: tallyTitle(tally),
    tally,
    detail: [
      c.names.slice(0, 3).join(", ") + (c.names.length > 3 ? "…" : ""),
      `${n > 1 ? "depuis le" : "le"} ${dayMonth(c.day)}`,
      place,
    ]
      .filter(Boolean)
      .join(" · "),
    date: c.day,
    amount: null,
    minutes: Math.min(2 * n, 30),
    href: `/pointeuse/emargement?e=${c.establishmentId}&d=${c.day}`,
    action: c.missing || c.arrivals ? "Corriger" : "Vérifier",
    ...(place ? { place } : {}),
  };
}

/* ── Achats : commandes à transmettre et livraisons à recevoir ────────────── */

export interface DeliveryRow {
  id: string;
  supplierName: string;
  establishmentName: string;
  state: "en_retard" | "aujourdhui" | "a_venir" | "recue";
  /** Aucun e-mail n'est parti chez le fournisseur, qui n'a pas confirmé. */
  toTransmit: boolean;
  expectedDate: string;
  totalHt: string;
}

/**
 * Une commande que le fournisseur n'a pas reçue ne sera pas livrée : « à transmettre », urgent, jamais « attendue
 * aujourd'hui ». Sa date passée, elle redevient une livraison à recevoir (elle a pu être passée au téléphone). Au-delà de
 * trois lignes du même genre, une seule : l'accueil reste lisible, la page Réceptions a la liste.
 */
export function fromDeliveries(rows: readonly DeliveryRow[], place: (d: DeliveryRow) => string | null): TodoTask[] {
  const fr = (iso: string) => iso.split("-").reverse().join("/");
  const unsent = (r: DeliveryRow) => r.toTransmit && (r.state === "aujourdhui" || r.state === "a_venir");
  const base = { module: "achats" as const };
  const group = (
    list: readonly DeliveryRow[],
    key: string,
    title: string,
    level: TodoLevel,
    action: string,
  ): TodoTask => ({
    ...base,
    key,
    level,
    title: `${list.length} ${title}`,
    detail:
      [...new Set(list.map((r) => r.supplierName))].slice(0, 3).join(", ") +
      (new Set(list.map((r) => r.supplierName)).size > 3 ? "…" : ""),
    date: list.map((r) => r.expectedDate).sort()[0]!,
    amount: null,
    minutes: 5 * list.length,
    parts: list.length,
    href: "/achats/receptions",
    action,
  });
  const line = (r: DeliveryRow): TodoTask => {
    const send = unsent(r);
    const when = r.state === "aujourdhui" ? "aujourd'hui" : `le ${fr(r.expectedDate)}`;
    return {
      ...base,
      key: `achats-${send ? "transmettre" : "recevoir"}-${r.id}`,
      level: send ? "urgent" : r.state === "aujourdhui" ? "jour" : "semaine",
      title: `${send ? "Transmettre la commande à" : "Recevoir"} ${r.supplierName}`,
      detail: [send ? `e-mail non parti, livraison prévue ${when}` : `attendue ${when}`, place(r)]
        .filter(Boolean)
        .join(" · "),
      date: r.expectedDate,
      amount: r.totalHt,
      minutes: 5,
      href: `/achats/commandes/${r.id}${send ? "" : "#reception"}`,
      action: send ? "Transmettre" : "Recevoir",
    };
  };
  const send = rows.filter(unsent);
  const late = rows.filter((r) => r.state === "en_retard");
  const today = rows.filter((r) => r.state === "aujourdhui" && !unsent(r));
  return [
    ...(send.length > 3
      ? [group(send, "achats-transmettre", "commandes à transmettre", "urgent", "Transmettre")]
      : send.map(line)),
    ...(late.length > 3
      ? [group(late, "achats-recevoir-retard", "livraisons en retard", "semaine", "Voir")]
      : late.map(line)),
    ...today.map(line),
  ];
}

/* ── Administratif : échéances des documents ───────────────────────────────── */

export interface DueDocument {
  id: string;
  title: string;
  expiresOn: string | null;
  noticeOn: string | null;
  establishmentId: string;
  establishment: string;
  due: { state: string; days: number | null };
}

/**
 * Documents échus (urgent : une assurance ou une licence périmée engage la responsabilité) ou qui le seront bientôt. Au-delà
 * de deux par état, une seule ligne : l'accueil reste lisible, la page Documents a la liste.
 */
export function fromDueDocuments(docs: readonly DueDocument[], place: (d: DueDocument) => string | null): TodoTask[] {
  const fr = (iso: string) => iso.split("-").reverse().join("/");
  return (["expired", "soon"] as const).flatMap((state) => {
    const list = docs.filter((d) => (d.due.state === "expired") === (state === "expired"));
    const level = state === "expired" ? ("urgent" as const) : ("semaine" as const);
    const base = { module: "administratif" as const, level, amount: null, href: "/administratif/documents" };
    if (list.length > 2)
      return [
        {
          ...base,
          key: `administratif-documents-${state}`,
          title: state === "expired" ? `${list.length} documents échus` : `${list.length} documents à renouveler`,
          detail:
            list
              .slice(0, 2)
              .map((d) => d.title)
              .join(", ") + "…",
          date: list[0]!.expiresOn ?? list[0]!.noticeOn,
          minutes: 10 * list.length,
          parts: list.length,
          action: "Voir",
        },
      ];
    return list.map((d) => {
      // Échéance encore loin mais préavis proche ou passé : c'est le préavis qu'il faut traiter.
      const notice = state === "soon" && d.due.state !== "soon";
      const date = notice ? d.noticeOn : d.expiresOn;
      return {
        ...base,
        key: `administratif-document-${d.id}`,
        // Un seul document en cause : le bouton l'ouvre, au lieu de la liste où il faut le retrouver.
        href: `/administratif/documents?e=${d.establishmentId}&doc=${d.id}`,
        title: `${notice ? "Préavis à décider" : state === "expired" ? "Document échu" : "À renouveler"} : ${d.title}`,
        detail: [
          date ? `${notice ? "préavis le" : state === "expired" ? "depuis le" : "avant le"} ${fr(date)}` : null,
          place(d),
        ]
          .filter(Boolean)
          .join(" · "),
        date,
        minutes: 10,
        action: notice ? "Décider" : "Renouveler",
      };
    });
  });
}

/* ── Message quand la liste est vide ──────────────────────────────────────── */

/**
 * Une liste vide n'a pas toujours le même sens (audit 360°, C08-002 et C08-003) : « rien à faire » ne se dit que si des
 * modules ont vraiment été lus, tous, pour une personne qui peut y agir.
 */
export function emptyTodoMessage(
  covered: readonly TodoModule[],
  failed: readonly TodoModule[],
  /** La carte « Mise en place » est affichée : un module pas encore paramétré n'est pas « à jour ». */
  settingUp = false,
  /** Restaurants visibles par la personne. */
  places = 1,
  /** Elle peut créer un restaurant elle-même. */
  canManage = false,
) {
  if (failed.length)
    return {
      ok: false,
      title: "Liste incomplète",
      text: `ALTAIR n'a pas pu lire ${failed.map((m) => TODO_MODULE_LABEL[m]).join(", ")}. Rechargez la page dans un instant.`,
    };
  // Restaurant supprimé, ou accès jamais ouvert (C08-249) : rien n'a été lu, « Tout est à jour » serait faux.
  if (!places)
    return {
      ok: false,
      title: "Aucun restaurant ouvert pour vous",
      text: canManage
        ? "Créez votre restaurant : ses tâches arriveront ici."
        : "Rien n'a donc été vérifié. Demandez à la direction de vous ouvrir un restaurant dans Réglages, Équipe et accès.",
      // C07-174 : la page à ouvrir est à un toucher, pas seulement nommée.
      lien: canManage ? { href: "/administration", label: "Créer mon restaurant" } : undefined,
    };
  if (!covered.length)
    return {
      ok: false,
      title: "Aucune tâche pour votre accès",
      text: "Vous pouvez consulter les modules, mais les tâches de l'équipe ne vous sont pas confiées ici.",
    };
  if (settingUp)
    return {
      ok: false,
      title: "Aucune tâche pour l'instant",
      text: "Les tâches du jour arriveront ici au fil de la mise en place.",
    };
  return {
    ok: true,
    title: "Rien à faire",
    // « Tout est à jour : Finance » se lisait sous « ventes en retard pour 2 restaurants » (C08-269).
    text: `Aucune tâche ne vous attend. ${covered.length > 1 ? "Modules vérifiés" : "Module vérifié"} : ${covered.map((m) => TODO_MODULE_LABEL[m]).join(", ")}.`,
  };
}
