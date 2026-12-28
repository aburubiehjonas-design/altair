/**
 * QCM des étapes de vente (v0.804), côté salarié (Mon espace) et résultats de la direction. Un QCM s'ouvre seulement pendant le
 * service, après signature de la note d'information. La bonne réponse ne quitte le serveur qu'une fois le QCM rendu.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  QUIZ_KEEP_MONTHS,
  averageMark,
  currentQuizDay,
  errorsByStep,
  markOf,
  shownOrder,
  type Unoffered,
} from "@/lib/administratif/sales-steps";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { requireEstablishment } from "@/lib/services/core/scope";
import { myEmployee } from "@/lib/services/team/my-employee";
import { drawFor, loadGuide, quizAudience, quizNotes } from "@/lib/services/administratif/administratif-ventes";
import { parisDate, parisHHMM, serviceDay, stateAfter, type ClockKind } from "@/lib/team/clock";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { publishedForTeam } from "@/lib/team/planning";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { DomainError } from "@/lib/errors";

export class QuizError extends DomainError {}
const Q = schema.salesQuizzes,
  A = schema.salesQuizAnswers,
  C = schema.clockEvents;

/**
 * En service : pointé et pas en pause. Un restaurant sans pointage depuis 14 jours se règle sur le planning publié (shift en cours).
 */
async function onDuty(
  me: { id: string; organizationId: string; establishmentId: string },
  now: Date,
  dbx: DB,
): Promise<boolean> {
  const day = serviceDay(now);
  const [last] = await dbx
    .select({ kind: C.kind })
    .from(C)
    .where(and(eq(C.organizationId, me.organizationId), eq(C.employeeId, me.id), eq(C.day, day), eq(C.status, "ok")))
    .orderBy(desc(C.at))
    .limit(1);
  if (last) return stateAfter(last.kind as ClockKind) === "present";
  const [used] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(
      and(
        eq(C.organizationId, me.organizationId),
        eq(C.establishmentId, me.establishmentId),
        gte(C.day, parisDate(new Date(now.getTime() - 14 * 86_400_000))),
      ),
    )
    .limit(1);
  if (used) return false;
  const S = schema.shifts,
    W = schema.planningWeeks;
  const d = new Date(`${day}T00:00:00Z`);
  const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  // Semaine du restaurant du service (un salarié prêté suit celle de son hôte), sans le service d'un jour d'absence (C02-111).
  const shifts = await dbx
    .select({
      start: S.startTime,
      end: S.endTime,
      team: S.team,
      publishedAt: W.publishedAt,
      publishedTeams: W.publishedTeams,
    })
    .from(S)
    .innerJoin(
      W,
      and(eq(W.organizationId, S.organizationId), eq(W.establishmentId, S.establishmentId), eq(W.weekStart, monday)),
    )
    .where(and(eq(S.organizationId, me.organizationId), eq(S.employeeId, me.id), eq(S.date, day), expectedShift()));
  // Après minuit, l'heure continue sur la même journée de service (00:30 → 24:30), comme la fin d'un shift du soir.
  const t = parisHHMM(now);
  const at = parisDate(now) === day ? t : `${String(Number(t.slice(0, 2)) + 24)}${t.slice(2)}`;
  return shifts.some((s) => {
    if (!publishedForTeam(s, s.team)) return false;
    const end = s.end > s.start ? s.end : `${String(Number(s.end.slice(0, 2)) + 24)}${s.end.slice(2)}`;
    return s.start <= at && at < end;
  });
}

type Me = NonNullable<Awaited<ReturnType<typeof myEmployee>>>;
/** QCM du jour de l'établissement, créé (questions figées) s'il n'existe pas encore. */
async function openQuiz(me: Me, g: Awaited<ReturnType<typeof loadGuide>>, day: string, create: boolean, dbx: DB) {
  const where = and(eq(Q.organizationId, me.organizationId), eq(Q.establishmentId, me.establishmentId), eq(Q.day, day));
  const [found] = await dbx.select().from(Q).where(where);
  if (found || !create) return found ?? null;
  const questions = await drawFor(me.organizationId, me.establishmentId, g, day, dbx);
  if (!questions.length) return null;
  await dbx
    .insert(Q)
    .values({
      organizationId: me.organizationId,
      establishmentId: me.establishmentId,
      day,
      stepsVersion: g.version,
      questions,
      stepTitles: Object.fromEntries(g.steps.map((s) => [s.id, s.title])),
    })
    .onConflictDoNothing();
  return (await dbx.select().from(Q).where(where))[0] ?? null;
}

async function mine(ctx: AccessContext, now: Date, create: boolean, dbx: DB) {
  assertPermission(ctx, "self.view");
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt) return null;
  const g = await loadGuide(ctx.organizationId, me.establishmentId, dbx);
  if (!g.enabled) return null;
  // Journée de service : un QCM ouvert avant minuit reste celui du soir jusqu'à la fin du service.
  const today = serviceDay(now);
  const day = currentQuizDay(g.days, today, g.since);
  if (!day) return null;
  if (!(await quizAudience(ctx, me.establishmentId, g, today, dbx)).some((p) => p.id === me.id)) return null;
  const [notes, duty] = await Promise.all([quizNotes(ctx.organizationId, [me.id], dbx), onDuty(me, now, dbx)]);
  const signed = notes.get(me.id) === "signee";
  const quiz = await openQuiz(me, g, day, create && signed && duty, dbx);
  const [done] = quiz
    ? await dbx
        .select()
        .from(A)
        .where(and(eq(A.organizationId, ctx.organizationId), eq(A.quizId, quiz.id), eq(A.employeeId, me.id)))
    : [];
  return { me, g, day, quiz, done: done ?? null, note: notes.get(me.id) ?? "a_envoyer", duty };
}

/** Bandeau de Mon espace › Planning : rien, « à faire », « pendant le service », « note à signer » ou la note obtenue. */
export async function myQuizStatus(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  const m = await mine(ctx, now, false, dbx);
  if (!m) return null;
  if (m.done)
    return { state: "fait" as const, mark: markOf(m.done.correct, m.done.total), size: m.done.total, day: m.day };
  const size = m.quiz?.questions.length ?? m.g.size;
  // Note pas encore envoyée par la direction : le salarié n'a rien à faire, on ne lui montre rien.
  if (m.note === "a_envoyer") return null;
  // Plus assez de questions pour en faire un : « QCM à faire » menait à « Pas de QCM pour le moment ».
  if (!m.quiz && !(await drawFor(m.me.organizationId, m.me.establishmentId, m.g, m.day, dbx)).length) return null;
  const state = m.note === "envoyee" ? ("note" as const) : m.duty ? ("ouvert" as const) : ("attente" as const);
  return { state, mark: null, size, day: m.day };
}

/** Page du QCM : questions mélangées sans la bonne réponse, ou correction une fois rendu. */
export async function myQuiz(ctx: AccessContext, now: Date = new Date(), dbx: DB = defaultDb) {
  const m = await mine(ctx, now, true, dbx);
  if (!m) return null;
  const last = await dbx
    .select({ day: Q.day, correct: A.correct, total: A.total })
    .from(A)
    .innerJoin(Q, eq(Q.id, A.quizId))
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.employeeId, m.me.id)))
    .orderBy(desc(Q.day))
    .limit(8);
  const history = last.map((x) => ({ day: x.day, mark: markOf(x.correct, x.total) }));
  const base = { day: m.day, history, size: m.quiz?.questions.length ?? m.g.size };
  if (m.done && m.quiz) {
    const { questions, stepTitles } = m.quiz;
    const order = shownOrder(questions.length, `${m.quiz.id}:${m.me.id}`);
    return {
      ...base,
      state: "fait" as const,
      mark: markOf(m.done.correct, m.done.total),
      correct: m.done.correct,
      review: order.map((o) => {
        const q = questions[o.question]!,
          pick = m.done!.picks[o.question]!;
        return {
          text: q.text,
          step: q.stepId ? (stepTitles[q.stepId] ?? null) : null,
          ok: pick === 0,
          given: q.answers[pick]!,
          good: q.answers[0]!,
        };
      }),
    };
  }
  // Note jamais envoyée, ou expirée : « Ouvrir mes documents » menait à une page sans rien à signer (C05-098).
  if (m.note === "a_envoyer") return { ...base, state: "sans_note" as const };
  if (m.note !== "signee") return { ...base, state: "note" as const };
  if (!m.duty) return { ...base, state: "attente" as const };
  if (!m.quiz) return null;
  const quiz = m.quiz;
  return {
    ...base,
    state: "ouvert" as const,
    quizId: quiz.id,
    questions: shownOrder(quiz.questions.length, `${quiz.id}:${m.me.id}`).map((o) => {
      const q = quiz.questions[o.question]!;
      return { text: q.text, answers: o.answers.map((i) => q.answers[i]!) };
    }),
  };
}

/** Rend le QCM. `choices` : place choisie (0 à 3) pour chaque question, dans l'ordre montré. */
export async function submitMyQuiz(
  ctx: AccessContext,
  quizId: string,
  choices: number[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new QuizError(m));
  const m = await mine(ctx, now, true, dbx);
  if (!m?.quiz || m.quiz.id !== quizId)
    throw new QuizError("Ce QCM est terminé : ouvrez le nouveau depuis Mon espace.");
  if (m.done) throw new QuizError("Vous avez déjà répondu à ce QCM.");
  if (m.note !== "signee") throw new QuizError("Signez d'abord la note d'information, dans Documents.");
  if (!m.duty) throw new QuizError("Le QCM se fait pendant votre service : pointez votre arrivée, puis recommencez.");
  const n = m.quiz.questions.length;
  if (choices.length !== n || choices.some((c) => !Number.isInteger(c) || c < 0 || c > 3))
    throw new QuizError("Répondez à toutes les questions.");
  const picks = new Array<number>(n);
  shownOrder(n, `${quizId}:${m.me.id}`).forEach((o, i) => (picks[o.question] = o.answers[choices[i]!]!));
  const correct = picks.filter((p) => p === 0).length;
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(A)
      .values({ organizationId: ctx.organizationId, quizId, employeeId: m.me.id, picks, correct, total: n })
      .onConflictDoNothing()
      .returning({ id: A.id });
    if (!row) throw new QuizError("Vous avez déjà répondu à ce QCM.");
    // La note reste hors du journal : elle s'efface après 12 mois, le journal non.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales_quiz.answer",
      entityType: "sales_quiz",
      entityId: quizId,
      after: { day: m.day },
    });
  });
  return { mark: markOf(correct, n) };
}

/**
 * Salariés à qui le QCM n'a jamais été proposé. « Pas répondu » les mettait en faute devant la direction (C05-109). Même règle que
 * l'ouverture (`onDuty`) : le pointage, ou le planning publié quand le restaurant ne pointe pas (C05-149).
 */
async function notOffered(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  people: readonly { id: string }[],
  now: Date,
  dbx: DB,
): Promise<Map<string, Unoffered>> {
  const ids = people.map((p) => p.id);
  if (!ids.length) return new Map();
  const notes = await quizNotes(ctx.organizationId, ids, dbx);
  const came = await dbx
    .selectDistinct({ id: C.employeeId, since: sql<boolean>`${C.day} >= ${day}` })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.establishmentId, establishmentId),
        eq(C.status, "ok"),
        gte(C.day, [day, parisDate(new Date(now.getTime() - 14 * 86_400_000))].sort()[0]!),
      ),
    );
  const here = new Set(came.filter((x) => x.since).map((x) => x.id));
  const planned = came.length ? null : await plannedSince(ctx, ids, day, now, dbx);
  const out = new Map<string, Unoffered>();
  for (const id of ids)
    if (notes.get(id) !== "signee") out.set(id, notes.get(id) === "envoyee" ? "note" : "envoi");
    else if (planned) {
      if (!planned.has(id)) out.set(id, "planning");
    } else if (!here.has(id)) out.set(id, "repos");
  return out;
}

/** Salariés dont un service publié, hors absence, a commencé depuis ce jour. */
async function plannedSince(ctx: AccessContext, ids: string[], day: string, now: Date, dbx: DB): Promise<Set<string>> {
  const S = schema.shifts,
    W = schema.planningWeeks;
  const rows = await dbx
    .select({
      id: S.employeeId,
      date: S.date,
      start: S.startTime,
      team: S.team,
      publishedAt: W.publishedAt,
      publishedTeams: W.publishedTeams,
    })
    .from(S)
    .innerJoin(
      W,
      and(
        eq(W.organizationId, S.organizationId),
        eq(W.establishmentId, S.establishmentId),
        eq(W.weekStart, sql`date_trunc('week', ${S.date}::timestamp)::date`),
      ),
    )
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.employeeId, ids),
        gte(S.date, day),
        lte(S.date, parisDate(now)),
        expectedShift(),
      ),
    );
  const at = `${parisDate(now)} ${parisHHMM(now)}`;
  return new Set(
    rows.filter((x) => publishedForTeam(x, x.team) && `${x.date} ${x.start}` <= at).flatMap((x) => x.id ?? []),
  );
}

/* ── Résultats (direction) ─────────────────────────────────────────────── */
/**
 * Résultats d'un jour de QCM (le dernier par défaut), comparés au précédent, et moyennes des sept derniers. `days` : tous les QCM
 * encore gardés ; avec deux QCM par semaine, une limite à 60 en cachait la moitié (C05-147).
 */
export async function quizResults(
  ctx: AccessContext,
  establishmentId: string,
  wanted: string | null = null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  // Notes de salariés : la direction seulement (annoncé dans la note d'information).
  assertPermission(ctx, "team.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees;
  const all = await dbx
    .select({ id: Q.id, day: Q.day })
    .from(Q)
    .where(and(eq(Q.organizationId, ctx.organizationId), eq(Q.establishmentId, est.id)))
    .orderBy(desc(Q.day));
  const at = Math.max(0, wanted ? all.findIndex((q) => q.day === wanted) : 0);
  const [quiz] = all[at]
    ? await dbx
        .select({ id: Q.id, day: Q.day, questions: Q.questions, stepTitles: Q.stepTitles })
        .from(Q)
        .where(and(eq(Q.organizationId, ctx.organizationId), eq(Q.id, all[at].id)))
    : [];
  if (!quiz) return { establishment: est.name, days: [], result: null };
  const shown = all.slice(at, at + 7);
  const answers = await dbx
    .select({
      quizId: A.quizId,
      who: A.employeeId,
      picks: A.picks,
      correct: A.correct,
      total: A.total,
      firstName: E.firstName,
      lastName: E.lastName,
    })
    .from(A)
    .innerJoin(E, eq(E.id, A.employeeId))
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        inArray(
          A.quizId,
          shown.map((q) => q.id),
        ),
      ),
    )
    .orderBy(asc(E.lastName), asc(E.firstName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName,
      ),
    );
  const of = (id: string | undefined) => answers.filter((a) => a.quizId === id);
  const mark = (a: { correct: number; total: number }) => markOf(a.correct, a.total);
  const here = of(quiz.id),
    before = of(shown[1]?.id);
  const g = await loadGuide(ctx.organizationId, est.id, dbx);
  const audience = await quizAudience(ctx, est.id, g, parisDate(now), dbx);
  const position = new Map(audience.map((p) => [p.id, p.position]));
  const absent = at === 0 ? await notOffered(ctx, est.id, quiz.day, audience, now, dbx) : new Map<string, Unoffered>();
  const title = (id: string) => quiz.stepTitles[id] ?? "Étape retirée";
  const previous = (id: string) => {
    const b = before.find((x) => x.who === id);
    return b ? mark(b) : null;
  };
  const rows = [
    ...here.map((a) => ({
      id: a.who,
      name: `${a.firstName} ${a.lastName}`,
      position: position.get(a.who) ?? null,
      mark: mark(a) as number | null,
      before: previous(a.who),
      waiting: null as Unoffered | null,
      review: errorsByStep(quiz.questions, [a])
        .slice(0, 2)
        .map((x) => title(x.stepId)),
    })),
    // Le dernier QCM seulement : l'équipe d'aujourd'hui n'est pas celle d'un ancien QCM.
    ...(at === 0
      ? audience
          .filter((p) => !here.some((a) => a.who === p.id))
          .map((p) => ({
            id: p.id,
            name: `${p.firstName} ${p.lastName}`,
            position: p.position,
            mark: null as number | null,
            before: previous(p.id),
            waiting: absent.get(p.id) ?? null,
            review: [] as string[],
          }))
      : []),
  ];
  const worst = errorsByStep(quiz.questions, here)[0] ?? null;
  return {
    establishment: est.name,
    days: all.map((q) => q.day),
    result: {
      day: quiz.day,
      size: quiz.questions.length,
      average: averageMark(here.map(mark)),
      averageBefore: averageMark(before.map(mark)),
      answers: here.length,
      // Seulement ceux qui ont pu l'ouvrir : note signée et venus travailler (C05-109).
      expected: rows.filter((x) => !x.waiting).length,
      // `next` : le prochain tirage la reprend. Faux sur un ancien QCM, ou si l'étape a été retirée depuis (C05-148).
      /** Un prochain QCM est prévu et celui-ci est le dernier : on peut annoncer ce qu'il reprendra. */
      coming: at === 0 && g.enabled,
      toReview: worst
        ? {
            step: title(worst.stepId),
            people: worst.people,
            next: at === 0 && g.steps.some((s) => s.id === worst.stepId),
          }
        : null,
      rows,
      series: shown
        .map((q) => ({ day: q.day, average: averageMark(of(q.id).map(mark)) }))
        .filter((x): x is { day: string; average: number } => x.average !== null)
        .reverse(),
    },
  };
}
export type QuizResults = NonNullable<Awaited<ReturnType<typeof quizResults>>["result"]>;

/** QCM et notes de plus de 12 mois effacés par le planificateur. Toutes organisations : traitement technique, sans session. */
export async function purgeOldQuizzes(now: Date = new Date(), dbx: DB = defaultDb): Promise<number> {
  // Le 29 février, douze mois plus tôt est le 28 : « 29 février 2027 » devenait le 1er mars (C16-293).
  const limit = addMonthsClamped(parisDate(now), -QUIZ_KEEP_MONTHS);
  return withoutTenant(async () => {
    const rows = await dbx.delete(Q).where(lt(Q.day, limit)).returning({ id: Q.id });
    return rows.length;
  });
}
