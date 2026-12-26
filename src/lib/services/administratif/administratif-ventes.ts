/**
 * Administratif › Étapes de vente (v0.804) : la consigne de vente de l'établissement (étapes, affiche A4) et les réglages du QCM
 * de la semaine. Sans modification, l'établissement utilise le modèle d'ALTAIR. Les questions sortent des étapes, sans IA.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { positionKey } from "@/lib/administratif/job-sheets";
import {
  DEFAULT_STEPS,
  QUIZ_KEEP_MONTHS,
  QUIZ_NOTE_KIND,
  QUIZ_NOTE_LABEL,
  bareSentence,
  drawQuiz,
  currentQuizDay,
  errorsByStep,
  nextQuizDay,
  type SalesStep,
} from "@/lib/administratif/sales-steps";
import { renderPdf } from "@/lib/documents/pdf";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loadEmployer, withCompanyMarks } from "@/lib/services/team/hr-documents";
import { sendForSignature, signatureMailReady } from "@/lib/services/team/signatures";
import { sendEach, staffOf } from "@/lib/services/administratif/administratif-postes";
import { DomainError, NotFoundError } from "@/lib/errors";
import { todayParis } from "@/lib/web/scope";

export class SalesGuideError extends DomainError {}
const G = schema.salesGuides;
const MAX_STEPS = 15;
const MAX_CUSTOM = 60;

const stepSchema = z.object({
  title: z.string().trim().min(2, "Donnez un nom à l'étape.").max(60, "Nom de l'étape : 60 caractères au plus."),
  timing: z.string().trim().max(60, "Délai : 60 caractères au plus.").default(""),
  instruction: z.string().trim().min(3, "Écrivez la consigne.").max(200, "Consigne : 200 caractères au plus."),
  phrase: z.string().trim().max(160, "Phrase : 160 caractères au plus.").default("").transform(bareSentence),
});
export type StepInput = z.input<typeof stepSchema>;

/** Étapes et réglages tels qu'enregistrés, sinon le modèle. Lecture interne : l'appelant a vérifié l'établissement. */
export async function loadGuide(organizationId: string, establishmentId: string, dbx: DB = defaultDb) {
  const [row] = await dbx
    .select()
    .from(G)
    .where(and(eq(G.establishmentId, establishmentId), eq(G.organizationId, organizationId)));
  return {
    exists: !!row,
    steps: row?.steps ?? [...DEFAULT_STEPS],
    version: row?.version ?? 1,
    updatedAt: row?.updatedAt ?? null,
    enabled: row?.quizEnabled ?? false,
    since: row?.quizSince ?? null,
    size: row?.quizSize ?? 10,
    days: row?.quizDays ?? [1],
    positions: row?.quizPositions ?? [],
    draw: row?.quizDraw ?? 0,
    custom: row?.quizCustom ?? [],
  };
}
export type Guide = Awaited<ReturnType<typeof loadGuide>>;

export async function salesGuide(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return { ...(await loadGuide(ctx.organizationId, est.id, dbx)), establishment: est.name };
}

type Patch = Partial<typeof G.$inferInsert>;
/**
 * Lit la ligne verrouillée, applique le changement et l'écrit au journal. Rend `short` : QCM activé, mais plus assez de questions
 * pour en faire un (il ne s'ouvre alors pour personne).
 */
async function change(
  ctx: AccessContext,
  establishmentId: string,
  action: string,
  apply: (g: Guide) => { patch: Patch; after: Record<string, unknown> },
  dbx: DB,
) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    await tx
      .insert(G)
      .values({
        establishmentId: est.id,
        organizationId: ctx.organizationId,
        steps: [...DEFAULT_STEPS],
        updatedBy: ctx.userId,
      })
      .onConflictDoNothing();
    await tx.select({ id: G.establishmentId }).from(G).where(eq(G.establishmentId, est.id)).for("update");
    const g = await loadGuide(ctx.organizationId, est.id, tx as unknown as DB);
    const { patch, after } = apply(g);
    await tx
      .update(G)
      // L'affiche porte la version et cette date : un réglage du QCM ne change ni l'une ni l'autre (C05-084).
      .set({
        ...patch,
        updatedBy: ctx.userId,
        ...(patch.version && patch.version !== g.version ? { updatedAt: new Date() } : {}),
      })
      .where(and(eq(G.establishmentId, est.id), eq(G.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action,
      entityType: "sales_guide",
      entityId: est.id,
      after,
    });
    const steps = patch.steps ?? g.steps;
    const custom = patch.quizCustom ?? g.custom;
    const enabled = patch.quizEnabled ?? g.enabled;
    return { short: enabled && !drawQuiz({ steps, custom, size: g.size, seed: "essai" }).length };
  });
}

export async function saveStep(
  ctx: AccessContext,
  establishmentId: string,
  input: StepInput,
  id: string | null = null,
  dbx: DB = defaultDb,
) {
  const v = stepSchema.parse(input);
  return change(
    ctx,
    establishmentId,
    "sales_guide.step",
    (g) => {
      if (id && !g.steps.some((s) => s.id === id)) throw new NotFoundError("Étape introuvable.");
      if (!id && g.steps.length >= MAX_STEPS) throw new SalesGuideError(`${MAX_STEPS} étapes au plus.`);
      if (g.steps.some((s) => s.id !== id && positionKey(s.title) === positionKey(v.title)))
        throw new SalesGuideError(`L'étape « ${v.title} » existe déjà.`);
      const steps: SalesStep[] = id
        ? g.steps.map((s) => (s.id === id ? { id, ...v } : s))
        : [...g.steps, { id: randomUUID().slice(0, 8), ...v }];
      const old = g.steps.find((s) => s.id === id);
      const same = !!old && (Object.keys(v) as (keyof typeof v)[]).every((k) => old[k] === v[k]);
      return { patch: { steps, version: g.version + (same ? 0 : 1) }, after: { ...v, id: id ?? steps.at(-1)!.id } };
    },
    dbx,
  );
}

/** Monte (-1) ou descend (+1) une étape. */
export async function moveStep(
  ctx: AccessContext,
  establishmentId: string,
  id: string,
  by: -1 | 1,
  dbx: DB = defaultDb,
) {
  return change(
    ctx,
    establishmentId,
    "sales_guide.order",
    (g) => {
      const i = g.steps.findIndex((s) => s.id === id);
      if (i < 0) throw new NotFoundError("Étape introuvable.");
      const j = i + by;
      if (j < 0 || j >= g.steps.length) return { patch: {}, after: {} };
      const steps = [...g.steps];
      [steps[i], steps[j]] = [steps[j]!, steps[i]!];
      return { patch: { steps, version: g.version + 1 }, after: { order: steps.map((s) => s.title) } };
    },
    dbx,
  );
}

export async function removeStep(ctx: AccessContext, establishmentId: string, id: string, dbx: DB = defaultDb) {
  return change(
    ctx,
    establishmentId,
    "sales_guide.remove",
    (g) => {
      const s = g.steps.find((x) => x.id === id);
      if (!s) throw new NotFoundError("Étape introuvable.");
      if (g.steps.length <= 1) throw new SalesGuideError("Gardez au moins une étape.");
      return {
        patch: { steps: g.steps.filter((x) => x.id !== id), version: g.version + 1 },
        after: { title: s.title },
      };
    },
    dbx,
  );
}

/* ── Réglages du QCM ───────────────────────────────────────────────────── */
export const quizSettingsSchema = z.object({
  size: z.coerce.number().refine((n) => n === 10 || n === 20, "Choisissez 10 ou 20 questions."),
  days: z.array(z.coerce.number().int().min(1).max(7)).min(1, "Choisissez au moins un jour."),
  positions: z.array(z.string().trim().min(1).max(80)).min(1, "Choisissez au moins un poste.").max(30),
});
export async function saveQuizSettings(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof quizSettingsSchema>,
  enable: boolean,
  dbx: DB = defaultDb,
  today = todayParis(),
) {
  // Arrêter doit toujours marcher, même sans poste ni jour coché : les réglages enregistrés restent alors tels quels.
  const read = quizSettingsSchema.safeParse(input);
  if (enable && !read.success) throw read.error;
  const v = read.data;
  await change(
    ctx,
    establishmentId,
    enable ? "sales_quiz.settings" : "sales_quiz.stop",
    (g) => {
      if (!v) return { patch: { quizEnabled: false }, after: { enabled: false } };
      const days = [...new Set(v.days)].sort((a, b) => a - b);
      if (enable && drawQuiz({ steps: g.steps, custom: g.custom, size: v.size, seed: "essai" }).length < v.size)
        throw new SalesGuideError(
          `Il n'y a pas assez de questions pour un QCM de ${v.size}. Ajoutez des étapes ou écrivez des questions.`,
        );
      return {
        patch: {
          quizSize: v.size,
          quizDays: days,
          quizPositions: [...new Set(v.positions)],
          quizEnabled: enable,
          ...(enable && !g.enabled ? { quizSince: today } : {}),
        },
        after: { ...v, days, enabled: enable },
      };
    },
    dbx,
  );
}

export async function redrawQuiz(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  await change(
    ctx,
    establishmentId,
    "sales_quiz.redraw",
    (g) => ({ patch: { quizDraw: g.draw + 1 }, after: { draw: g.draw + 1 } }),
    dbx,
  );
}

const answer = z.string().trim().min(1, "Écrivez les quatre réponses.").max(160, "Réponse : 160 caractères au plus.");
const questionSchema = z.object({
  text: z.string().trim().min(5, "Écrivez la question.").max(240, "Question : 240 caractères au plus."),
  stepId: z.string().trim().max(40).nullable().default(null),
  answers: z
    .array(answer)
    .length(4, "Écrivez les quatre réponses.")
    .refine((a) => new Set(a.map(positionKey)).size === 4, "Les quatre réponses doivent être différentes."),
});
/** Écrit une question, ou corrige celle qui porte cette clé (une question automatique corrigée devient une question écrite). */
export async function saveQuestion(
  ctx: AccessContext,
  establishmentId: string,
  input: z.input<typeof questionSchema>,
  key: string | null = null,
  dbx: DB = defaultDb,
) {
  const v = questionSchema.parse(input);
  return change(
    ctx,
    establishmentId,
    "sales_quiz.question",
    (g) => {
      const stepId = v.stepId && g.steps.some((s) => s.id === v.stepId) ? v.stepId : null;
      const id = key?.startsWith("q:") ? key.slice(2) : null;
      if (id && !g.custom.some((c) => c.id === id)) throw new NotFoundError("Question introuvable.");
      if (!id && g.custom.length >= MAX_CUSTOM) throw new SalesGuideError(`${MAX_CUSTOM} questions écrites au plus.`);
      const custom = id
        ? g.custom.map((c) => (c.id === id ? { ...c, ...v, stepId } : c))
        : [
            ...g.custom.filter((c) => !key || c.replaces !== key),
            { id: randomUUID().slice(0, 8), ...v, stepId, replaces: key },
          ];
      return { patch: { quizCustom: custom }, after: { text: v.text, id: key } };
    },
    dbx,
  );
}
export async function removeQuestion(ctx: AccessContext, establishmentId: string, key: string, dbx: DB = defaultDb) {
  return change(
    ctx,
    establishmentId,
    "sales_quiz.question_remove",
    (g) => {
      const q = g.custom.find((c) => `q:${c.id}` === key);
      if (!q) throw new NotFoundError("Question introuvable.");
      return { patch: { quizCustom: g.custom.filter((c) => c !== q) }, after: { text: q.text } };
    },
    dbx,
  );
}

/* ── Tirage ────────────────────────────────────────────────────────────── */
/** Étapes les plus ratées au dernier QCM avant ce jour (deux au plus) : elles passent en priorité. */
async function weakSteps(organizationId: string, establishmentId: string, before: string, dbx: DB) {
  const Q = schema.salesQuizzes,
    A = schema.salesQuizAnswers;
  const rows = await dbx
    .select({ day: Q.day, questions: Q.questions, picks: A.picks, who: A.employeeId })
    .from(Q)
    .innerJoin(A, eq(A.quizId, Q.id))
    .where(and(eq(Q.organizationId, organizationId), eq(Q.establishmentId, establishmentId)))
    .orderBy(desc(Q.day))
    .limit(200);
  const last = rows.filter((r) => r.day < before);
  const day = last[0]?.day;
  const same = last.filter((r) => r.day === day);
  if (!same.length) return [];
  return errorsByStep(same[0]!.questions, same)
    .slice(0, 2)
    .map((x) => x.stepId);
}
export async function drawFor(organizationId: string, establishmentId: string, g: Guide, day: string, dbx: DB) {
  return drawQuiz({
    steps: g.steps,
    custom: g.custom,
    size: g.size,
    seed: `${establishmentId}:${day}:${g.draw}`,
    weak: await weakSteps(organizationId, establishmentId, day, dbx),
  });
}

/** Salariés concernés par le QCM : ceux dont le contrat porte un des postes choisis. */
export async function quizAudience(ctx: AccessContext, establishmentId: string, g: Guide, today: string, dbx: DB) {
  const keys = new Set(g.positions.map(positionKey));
  return (await staffOf(ctx, establishmentId, today, dbx)).filter((p) => keys.has(positionKey(p.position)));
}

export type NoteState = "signee" | "envoyee" | "a_envoyer";
export async function quizNotes(organizationId: string, employeeIds: string[], dbx: DB = defaultDb) {
  const S = schema.signatureRequests;
  const by = new Map<string, NoteState>();
  if (!employeeIds.length) return by;
  const rows = await dbx
    .select({ employeeId: S.employeeId, status: S.status, expiresAt: S.expiresAt })
    .from(S)
    .where(and(eq(S.organizationId, organizationId), eq(S.kind, QUIZ_NOTE_KIND), inArray(S.employeeId, employeeIds)))
    .orderBy(asc(S.createdAt));
  for (const r of rows) {
    if (by.get(r.employeeId) === "signee") continue;
    if (r.status === "signe") by.set(r.employeeId, "signee");
    else by.set(r.employeeId, r.status === "en_attente" && r.expiresAt > new Date() ? "envoyee" : "a_envoyer");
  }
  return by;
}

/** Page « QCM » : prochain tirage, réglages, postes de l'équipe et note d'information à signer. */
export async function quizBoard(
  ctx: AccessContext,
  establishmentId: string,
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  assertPermission(ctx, "team.view");
  const g = await salesGuide(ctx, establishmentId, dbx);
  const staff = await staffOf(ctx, establishmentId, today, dbx);
  const positions = new Map<string, { position: string; count: number }>();
  for (const p of staff) {
    const k = positionKey(p.position);
    positions.set(k, { position: positions.get(k)?.position ?? p.position, count: (positions.get(k)?.count ?? 0) + 1 });
  }
  // Un poste choisi que personne n'occupe en ce moment reste affiché : sinon « Enregistrer » le retirerait sans rien dire.
  const chosen = new Set(g.positions.map(positionKey));
  for (const p of g.positions)
    if (!positions.has(positionKey(p))) positions.set(positionKey(p), { position: p, count: 0 });
  const audience = await quizAudience(ctx, establishmentId, g, today, dbx);
  const notes = await quizNotes(
    ctx.organizationId,
    audience.map((a) => a.id),
    dbx,
  );
  const running = g.enabled ? currentQuizDay(g.days, today, g.since) : null;
  // Le QCM du jour garde ses questions dès sa première ouverture : l'aperçu porte alors sur le suivant.
  const [opened] = running
    ? await dbx
        .select({ id: schema.salesQuizzes.id })
        .from(schema.salesQuizzes)
        .where(
          and(
            eq(schema.salesQuizzes.organizationId, ctx.organizationId),
            eq(schema.salesQuizzes.establishmentId, establishmentId),
            eq(schema.salesQuizzes.day, running),
          ),
        )
    : [];
  const day = (running && !opened ? running : nextQuizDay(g.days, today)) ?? today;
  return {
    guide: g,
    day,
    questions: await drawFor(ctx.organizationId, establishmentId, g, day, dbx),
    positions: [...positions.values()].sort((a, b) => a.position.localeCompare(b.position, "fr")),
    /** Postes choisis, écrits comme dans `positions` (« serveur » et « Serveur » sont le même poste). */
    chosen: [...positions].filter(([k]) => chosen.has(k)).map(([, p]) => p.position),
    audience: audience.map((a) => ({
      id: a.id,
      name: `${a.firstName} ${a.lastName}`,
      hasEmail: !!a.email,
      note: notes.get(a.id) ?? ("a_envoyer" as NoteState),
    })),
    /** Faux : la note partirait dans le vide, l'écran le dit avant l'envoi. */
    mailReady: await signatureMailReady(ctx, dbx),
  };
}

/* ── Note d'information ────────────────────────────────────────────────── */
/** Texte de la note (articles L1222-3 et L1222-4 du code du travail : le salarié est informé avant d'être évalué). */
async function notePdf(
  ctx: AccessContext,
  establishmentId: string,
  employee: { firstName: string; lastName: string } | null,
  dbx: DB,
) {
  const { employer, company } = await loadEmployer(ctx, establishmentId, dbx);
  const blocks = [
    { kind: "title" as const, text: "QCM sur les étapes de vente" },
    { kind: "subtitle" as const, text: "Note d'information au salarié" },
    {
      kind: "para" as const,
      text: `${employer.companyName} met en place des questionnaires courts sur les étapes de vente du restaurant${employer.establishmentName ? ` ${employer.establishmentName}` : ""}. Cette note vous informe, avant le premier questionnaire, de la façon dont ils fonctionnent.`,
    },
    { kind: "heading" as const, text: "À quoi ça sert" },
    {
      kind: "para" as const,
      text: "Vérifier que la consigne de vente est connue et savoir quoi revoir ensemble. C'est un outil de formation.",
    },
    { kind: "heading" as const, text: "Comment ça se passe" },
    {
      kind: "list" as const,
      items: [
        "10 ou 20 questions, quatre réponses possibles, dans Mon espace.",
        "Pendant votre temps de travail, jamais sur votre temps libre.",
        "Une note sur 20, calculée automatiquement : le nombre de bonnes réponses. Les bonnes réponses s'affichent à la fin.",
      ],
    },
    { kind: "heading" as const, text: "Vos résultats" },
    {
      kind: "list" as const,
      items: [
        "Ils sont vus par vous et par la direction seulement.",
        "Une note ne décide jamais seule d'une prime, d'une sanction ou de votre avenir dans l'entreprise.",
        `Ils sont effacés après ${QUIZ_KEEP_MONTHS} mois.`,
        "Vous pouvez demander à les consulter, les faire corriger ou les contester auprès de votre employeur, et saisir la CNIL.",
      ],
    },
    { kind: "space" as const, size: 6 },
    { kind: "para" as const, text: "Votre signature confirme que vous avez reçu cette information.", size: 9 },
    {
      kind: "signatures" as const,
      left: ["L'Employeur", employer.representativeName ?? "", employer.representativeTitle ?? ""],
      right: ["Le salarié", employee ? `${employee.firstName} ${employee.lastName}` : "Nom, date et signature"],
    },
  ];
  const marked = employee ? (await withCompanyMarks(ctx.organizationId, company.id, blocks, {}, dbx)).blocks : blocks;
  const bytes = await renderPdf(marked, {
    title: QUIZ_NOTE_LABEL,
    author: employer.companyName,
    footer: `${employer.companyName} · ${QUIZ_NOTE_LABEL}`,
  });
  return { bytes, employer };
}
export async function quizNotePdf(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return (await notePdf(ctx, est.id, null, dbx)).bytes;
}

/** Envoie la note à signer aux salariés concernés qui ne l'ont ni signée ni reçue. */
export async function sendQuizNotes(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
  today = todayParis(),
) {
  assertPermission(ctx, "team.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const g = await loadGuide(ctx.organizationId, est.id, dbx);
  const audience = await quizAudience(ctx, est.id, g, today, dbx);
  if (!audience.length) throw new SalesGuideError("Choisissez et enregistrez d'abord les postes concernés.");
  const notes = await quizNotes(
    ctx.organizationId,
    audience.map((a) => a.id),
    dbx,
  );
  const due = audience.filter((a) => (notes.get(a.id) ?? "a_envoyer") === "a_envoyer");
  const noMail = due.filter((a) => !a.email).map((a) => `${a.firstName} ${a.lastName}`);
  const sendOne = async (p: (typeof due)[number]) => {
    const { bytes, employer } = await notePdf(ctx, est.id, p, dbx);
    await sendForSignature(
      ctx,
      p.id,
      {
        bytes,
        fileName: "note-information-qcm.pdf",
        info: {
          title: QUIZ_NOTE_LABEL,
          companyName: employer.companyName,
          representative: employer.representativeName || employer.companyName,
          establishmentId: est.id,
          email: p.email,
          firstName: p.firstName,
        },
      },
      { kind: QUIZ_NOTE_KIND, label: QUIZ_NOTE_LABEL },
      dbx,
    );
  };
  const r = await sendEach(
    due.filter((a) => a.email),
    (p) => `${p.firstName} ${p.lastName}`,
    sendOne,
  );
  return { ...r, noMail };
}
