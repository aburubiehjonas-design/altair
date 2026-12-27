/**
 * Étapes de vente et QCM (Administratif, v0.804), règles pures. Les questions sont tirées des étapes écrites par la direction :
 * aucune IA, et une question ne peut pas contredire la consigne affichée. La bonne réponse est toujours en position 0 côté serveur ;
 * l'ordre montré au salarié est mélangé par `shownOrder`, et la bonne réponse n'est envoyée qu'après coup.
 */
import { premierDuMois } from "@/lib/format/premier-du-mois";

export interface SalesStep {
  id: string;
  title: string;
  timing: string;
  instruction: string;
  phrase: string;
}
export interface QuizQuestion {
  /** Clé stable : `<étape>:<type>` pour une question tirée des étapes, `q:<id>` pour une question écrite. */
  key: string;
  stepId: string | null;
  text: string;
  /** Quatre réponses, la bonne en premier. */
  answers: string[];
}
/** Question écrite par la direction ; `replaces` : clé de la question automatique qu'elle remplace. */
export interface CustomQuestion {
  id: string;
  stepId: string | null;
  text: string;
  answers: string[];
  replaces: string | null;
}

export const QUIZ_SIZES = [10, 20] as const;
export type QuizSize = (typeof QUIZ_SIZES)[number];
export const QUIZ_NOTE_KIND = "note_qcm";
export const QUIZ_NOTE_LABEL = "Note d'information sur les QCM";
/** Notes effacées après 12 mois (annoncé dans la note d'information). */
export const QUIZ_KEEP_MONTHS = 12;

export const DEFAULT_STEPS: readonly SalesStep[] = [
  [
    "accueil",
    "Accueil",
    "30 secondes",
    "Regard, sourire, on salue en premier.",
    "Bonjour et bienvenue, vous êtes combien ?",
  ],
  [
    "installation",
    "Installation",
    "2 minutes",
    "On donne la carte et on présente le plat du jour.",
    "Aujourd'hui, le chef a préparé…",
  ],
  [
    "aperitif",
    "Apéritif et eau",
    "3 minutes",
    "On nomme deux apéritifs et on propose la carafe d'eau.",
    "Un spritz ou un kir pour commencer ?",
  ],
  [
    "commande",
    "Commande",
    "Dès la carte refermée",
    "On demande les allergies, on propose une entrée, on répète la commande.",
    "Avez-vous une allergie ?",
  ],
  [
    "boissons",
    "Vin et boissons",
    "Avec la commande",
    "On conseille un verre accordé au plat choisi.",
    "Avec l'entrecôte, je vous conseille…",
  ],
  [
    "repas",
    "Pendant le repas",
    "2 minutes après le plat",
    "On vérifie la table, puis on propose la deuxième boisson.",
    "Tout se passe bien ?",
  ],
  [
    "dessert",
    "Dessert et café",
    "Table débarrassée",
    "On revient avec la carte et on nomme un dessert.",
    "Un café gourmand pour terminer ?",
  ],
  [
    "addition",
    "Addition et au revoir",
    "3 minutes après la demande",
    "On remercie, on raccompagne, on invite à revenir.",
    "Merci, à très bientôt !",
  ],
].map(([id, title, timing, instruction, phrase]) => ({
  id: id!,
  title: title!,
  timing: timing!,
  instruction: instruction!,
  phrase: phrase!,
}));

const TIMING_FALLBACK = ["10 minutes", "Quand la salle est calme", "Quand le client appelle", "15 minutes"];

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
/** Phrase sans ses guillemets : ALTAIR les ajoute à l'affichage. */
export const bareSentence = (s: string) => s.trim().replace(/^[«"“\s]+|[»"”\s]+$/g, "");

/** Suite de nombres reproductible à partir d'un texte (tirage identique à l'aperçu et à l'envoi). */
export function seeded(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffled<T>(xs: readonly T[], rnd: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Trois mauvaises réponses toutes différentes entre elles et de la bonne, sinon null. */
function wrongAnswers(good: string, pool: string[], rnd: () => number): string[] | null {
  const seen = new Set([norm(good)]);
  const out: string[] = [];
  for (const x of shuffled(pool, rnd)) {
    const k = norm(x);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(x);
    if (out.length === 3) return out;
  }
  return null;
}

/** Toutes les questions possibles à partir des étapes. */
export function questionsFrom(steps: readonly SalesStep[], seed: string): QuizQuestion[] {
  const rnd = seeded(`${seed}:reponses`);
  const others = (i: number, f: (s: SalesStep) => string) => steps.filter((_, j) => j !== i).map(f);
  const out: QuizQuestion[] = [];
  const add = (s: SalesStep, type: string, text: string, good: string, pool: string[]) => {
    const wrong = good ? wrongAnswers(good, pool, rnd) : null;
    if (wrong) out.push({ key: `${s.id}:${type}`, stepId: s.id, text, answers: [good, ...wrong] });
  };
  // Une phrase ou une consigne reprise à deux étapes aurait deux bonnes réponses : on ne la demande pas.
  const unique = (f: (s: SalesStep) => string, v: string) => steps.filter((s) => norm(f(s)) === norm(v)).length === 1;
  steps.forEach((s, i) => {
    const timings = others(i, (x) => x.timing).filter(Boolean);
    add(s, "moment", `«\u00a0${s.title}\u00a0» : à quel moment, ou en combien de temps ?`, s.timing, [
      ...timings,
      ...(new Set(timings.map(norm)).size < 3 ? TIMING_FALLBACK : []),
    ]);
    add(
      s,
      "consigne",
      `Que fait-on à l'étape «\u00a0${s.title}\u00a0» ?`,
      s.instruction,
      others(i, (x) => x.instruction),
    );
    add(
      s,
      "phrase",
      `Quelle phrase dit-on à l'étape «\u00a0${s.title}\u00a0» ?`,
      s.phrase,
      others(i, (x) => x.phrase),
    );
    if (s.phrase && unique((x) => x.phrase, s.phrase))
      add(
        s,
        "etape",
        `«\u00a0${s.phrase}\u00a0» : à quelle étape le dit-on ?`,
        s.title,
        others(i, (x) => x.title),
      );
    const next = steps[i + 1];
    if (next)
      add(s, "suite", `Quelle étape vient juste après «\u00a0${s.title}\u00a0» ?`, next.title, [
        ...others(i, (x) => x.title).filter((t) => t !== next.title),
        s.title,
      ]);
  });
  return out;
}

/** Plus grand QCM possible avec les questions disponibles (20, 10 ou rien). */
export const possibleSize = (available: number, wanted: number): QuizSize | null =>
  wanted === 20 && available >= 20 ? 20 : available >= 10 ? 10 : null;

/**
 * Tirage d'un QCM : les questions écrites par la direction d'abord, puis les étapes à tour de rôle ; une étape mal réussie la fois
 * d'avant (`weak`) passe deux fois par tour.
 */
export function drawQuiz(o: {
  steps: readonly SalesStep[];
  custom: readonly CustomQuestion[];
  size: number;
  seed: string;
  weak?: readonly string[];
}): QuizQuestion[] {
  const rnd = seeded(`${o.seed}:tirage`);
  const replaced = new Set(o.custom.map((c) => c.replaces).filter(Boolean));
  const known = new Set(o.steps.map((s) => s.id));
  const written: QuizQuestion[] = o.custom.map((c) => ({
    key: `q:${c.id}`,
    stepId: c.stepId && known.has(c.stepId) ? c.stepId : null,
    text: c.text,
    answers: c.answers,
  }));
  const auto = questionsFrom(o.steps, o.seed).filter((q) => !replaced.has(q.key));
  const size = possibleSize(written.length + auto.length, o.size);
  if (!size) return [];
  const picked = shuffled(written, rnd).slice(0, size);
  const byStep = new Map(
    shuffled(o.steps, rnd).map(
      (s) =>
        [
          s.id,
          shuffled(
            auto.filter((q) => q.stepId === s.id),
            rnd,
          ),
        ] as const,
    ),
  );
  const weak = new Set(o.weak ?? []);
  const turn = [...byStep.keys()].sort((a, b) => Number(weak.has(b)) - Number(weak.has(a)));
  while (picked.length < size) {
    for (const id of turn) {
      const list = byStep.get(id)!;
      for (let k = weak.has(id) ? 2 : 1; k > 0 && picked.length < size; k--) {
        const q = list.shift();
        if (q) picked.push(q);
      }
    }
  }
  return shuffled(picked, rnd);
}

/** Ordre montré à un salarié : questions et réponses mélangées, le même s'il revient sur la page. */
export function shownOrder(count: number, seed: string): { question: number; answers: number[] }[] {
  const rnd = seeded(`${seed}:ordre`);
  return shuffled([...Array(count).keys()], rnd).map((question) => ({
    question,
    answers: shuffled([0, 1, 2, 3], rnd),
  }));
}

/** Note sur 20. Un QCM compte toujours 10 ou 20 questions : la note est un nombre entier. */
export const markOf = (correct: number, total: number) => Math.round((correct * 20) / total);
/** Moyenne à une décimale, null sans aucune note. */
export const averageMark = (marks: readonly number[]): number | null =>
  marks.length ? Math.round((marks.reduce((a, b) => a + b, 0) * 10) / marks.length) / 10 : null;
export const fmtMark = (m: number) => m.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

/** Erreurs par étape, de la plus ratée à la mieux réussie. `picks` : réponse choisie (0 = bonne) dans l'ordre des questions. */
export function errorsByStep(questions: readonly QuizQuestion[], answers: readonly { who: string; picks: number[] }[]) {
  const by = new Map<string, { asked: number; wrong: number; who: Set<string> }>();
  for (const a of answers)
    questions.forEach((q, i) => {
      if (!q.stepId) return;
      const s = by.get(q.stepId) ?? { asked: 0, wrong: 0, who: new Set<string>() };
      s.asked++;
      if (a.picks[i] !== 0) {
        s.wrong++;
        s.who.add(a.who);
      }
      by.set(q.stepId, s);
    });
  return [...by.entries()]
    .map(([stepId, s]) => ({ stepId, asked: s.asked, wrong: s.wrong, people: s.who.size }))
    .filter((x) => x.wrong > 0)
    .sort((a, b) => b.wrong * a.asked - a.wrong * b.asked || b.people - a.people || a.stepId.localeCompare(b.stepId));
}

/* ── Jours ─────────────────────────────────────────────────────────────── */
export const QUIZ_DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;
const shift = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** 1 = lundi … 7 = dimanche. */
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
/** Jour du QCM en cours : le dernier jour choisi, pas avant l'activation. */
export function currentQuizDay(days: readonly number[], today: string, since: string | null): string | null {
  for (let i = 0; i < 7; i++) {
    const d = shift(today, -i);
    if (since && d < since) return null;
    if (days.includes(weekday(d))) return d;
  }
  return null;
}
export function nextQuizDay(days: readonly number[], today: string): string | null {
  for (let i = 1; i <= 7; i++) if (days.includes(weekday(shift(today, i)))) return shift(today, i);
  return null;
}
/** « Un nouveau QCM chaque lundi et jeudi. » */
export function quizDaysLabel(days: readonly number[]): string {
  const names = [...days].sort((a, b) => a - b).map((d) => QUIZ_DAYS[d - 1]!);
  if (!names.length) return "Choisissez au moins un jour.";
  if (names.length === 7) return "Un nouveau QCM chaque jour.";
  const last = names.pop()!;
  return `Un nouveau QCM chaque ${names.length ? `${names.join(", ")} et ${last}` : last}.`;
}
/** « lundi 21 décembre » */
export const quizDayLabel = (day: string) =>
  premierDuMois(
    new Date(`${day}T00:00:00Z`).toLocaleDateString("fr-FR", {
      timeZone: "UTC",
      weekday: "long",
      day: "numeric",
      month: "long",
    }),
  );

/** Pourquoi le QCM ne s'est pas ouvert : information jamais envoyée (à la direction d'agir), pas encore signée, pas de service pointé ou prévu. */
export type Unoffered = "envoi" | "note" | "repos" | "planning";
const UNOFFERED: Record<Unoffered, string> = {
  envoi: "Information à envoyer",
  note: "Information à signer",
  repos: "Pas venu travailler",
  planning: "Pas prévu au planning",
};
/** Case « note » d'un salarié sans réponse : le QCM ne s'ouvre qu'avec la note d'information signée, pendant le service. */
export const noAnswerLabel = (waiting: Unoffered | null): string => (waiting ? UNOFFERED[waiting] : "Pas répondu");
