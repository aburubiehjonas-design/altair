/** v0.804 : étapes de vente et QCM (réglages, note à signer, service pointé, notes, droits, effacement). Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  myQuiz,
  myQuizStatus,
  purgeOldQuizzes,
  quizResults,
  submitMyQuiz,
} from "@/lib/services/administratif/administratif-qcm";
import {
  moveStep,
  quizBoard,
  quizNotePdf,
  redrawQuiz,
  removeQuestion,
  removeStep,
  salesGuide,
  saveQuestion,
  saveQuizSettings,
  saveStep,
  sendQuizNotes,
} from "@/lib/services/administratif/administratif-ventes";
import { quizDaysOf } from "@/lib/services/administratif/administratif-objectifs-envois";
import { saveMailSettings } from "@/lib/services/core/mail";
import { createEmployee } from "@/lib/services/team/team";
import { noAnswerLabel } from "@/lib/administratif/sales-steps";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, noa: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const hire = async (firstName: string, position: string) => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName,
    birthName: "Fictif",
    contract: { kind: "cdi", startDate: "2026-01-05", position, weeklyHours: "35", hourlyRateGross: "13" },
  });
  await db
    .update(schema.employees)
    .set({ email: `${firstName.toLowerCase()}@exemple.test` })
    .where(eq(schema.employees.id, id));
  return id;
};
// Lundi 21/12/2026 à midi, heure de Paris.
const NOON = new Date("2026-12-21T11:00:00Z");
const punch = (employeeId: string, kind: string, at: Date, day = "2026-12-21") =>
  db.insert(schema.clockEvents).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    employeeId,
    kind,
    at,
    day,
    source: "borne",
    createdBy: A.ctx.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ventes");
  B = await makeTenant("VentesVoisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Ventes SAS" })).id,
      name: "Bistrot Ventes",
    })
  ).id;
  lina = await hire("Lina", "Serveuse");
  noa = await hire("Noa", "Chef de rang");
  await hire("Sacha", "Plongeur");
  // Le compte de l'organisation de test joue aussi le rôle de Lina dans Mon espace.
  await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, lina));
});
afterAll(async () => {
  await pool.end();
});

describe("étapes de vente", () => {
  it("modèle sans rien saisir, puis version qui suit les changements de texte", async () => {
    expect(await salesGuide(A.ctx, est)).toMatchObject({ exists: false, version: 1 });
    const step = { title: "Vestiaire", timing: "1 minute", instruction: "On prend les manteaux.", phrase: "« Merci »" };
    await saveStep(A.ctx, est, step);
    let g = await salesGuide(A.ctx, est);
    expect([g.steps.length, g.version, g.steps[8]!.phrase]).toEqual([9, 2, "Merci"]);
    const id = g.steps[8]!.id;
    await saveStep(A.ctx, est, step, id);
    expect((await salesGuide(A.ctx, est)).version).toBe(2);
    await expect(saveStep(A.ctx, est, { ...step, title: "ACCUEIL" })).rejects.toThrow(/existe déjà/);
    await moveStep(A.ctx, est, id, -1);
    expect((await salesGuide(A.ctx, est)).steps[7]!.id).toBe(id);
    await removeStep(A.ctx, est, id);
    g = await salesGuide(A.ctx, est);
    expect([g.steps.length, g.version]).toEqual([8, 4]);
    await expect(removeStep(A.ctx, est, id)).rejects.toThrow(/introuvable/);
  });
  it("droits et isolation", async () => {
    await expect(redrawQuiz(as("viewer"), est)).rejects.toThrow(PermissionDeniedError);
    await expect(salesGuide(as("staff"), est)).rejects.toThrow(PermissionDeniedError);
    await expect(salesGuide(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    await expect(quizResults(as("viewer"), est)).rejects.toThrow(PermissionDeniedError);
    await expect(sendQuizNotes(as("viewer"), est)).rejects.toThrow(PermissionDeniedError);
  });
});

describe("QCM", () => {
  const settings = { size: 10, days: [1], positions: ["Serveuse", "Chef de rang"] };
  it("réglages : jours et postes obligatoires, questions écrites et corrigées", async () => {
    await expect(saveQuizSettings(A.ctx, est, { ...settings, days: [] }, true)).rejects.toThrow();
    await expect(saveQuizSettings(A.ctx, est, { ...settings, positions: [] }, true)).rejects.toThrow();
    const q = { text: "Quel est le vin du mois ?", answers: ["Un chinon", "Un porto", "Un cidre", "Aucun"] };
    await expect(saveQuestion(A.ctx, est, { ...q, answers: ["a", "A", "b", "c"] })).rejects.toThrow(/différentes/);
    await saveQuestion(A.ctx, est, { ...q, stepId: "boissons" });
    const b = await quizBoard(A.ctx, est, "2026-12-20");
    const mine = b.questions.find((x) => x.text === q.text)!;
    expect(mine.stepId).toBe("boissons");
    expect(b.positions.map((p) => p.position)).toEqual(["Chef de rang", "Plongeur", "Serveuse"]);
    const auto = b.questions.find((x) => !x.key.startsWith("q:"))!;
    await saveQuestion(A.ctx, est, { text: "Question corrigée ?", answers: auto.answers }, auto.key);
    const after = await quizBoard(A.ctx, est, "2026-12-20");
    expect(after.questions.map((x) => x.key)).not.toContain(auto.key);
    expect(after.questions.some((x) => x.text === "Question corrigée ?")).toBe(true);
    await removeQuestion(A.ctx, est, mine.key);
    await expect(removeQuestion(A.ctx, est, mine.key)).rejects.toThrow(/introuvable/);
  });
  it("s'arrête sans poste coché, garde les postes vides ou écrits autrement, prévient s'il manque des questions", async () => {
    const extra = (
      await createEstablishment(A.ctx, {
        companyId: (await createCompany(A.ctx, { legalName: "Ventes Deux SAS" })).id,
        name: "Bistrot Sans Équipe",
      })
    ).id;
    await saveQuizSettings(A.ctx, extra, { ...settings, days: [1, 2, 3, 4, 5, 6, 7], positions: ["Serveur"] }, true);
    expect((await quizDaysOf(A.ctx, extra)).quizDays).toBe("tous les jours");
    await saveQuizSettings(A.ctx, extra, { ...settings, positions: ["Serveur"] }, true);
    expect((await quizDaysOf(A.ctx, extra)).quizDays).toBe("lundi");
    let b = await quizBoard(A.ctx, extra, "2026-12-20");
    expect([b.positions, b.chosen]).toEqual([[{ position: "Serveur", count: 0 }], ["Serveur"]]);
    // Retraits jusqu'à ne plus pouvoir faire dix questions : le dernier le dit, et le QCM n'a plus rien à poser.
    const short: boolean[] = [];
    for (const s of b.guide.steps.slice(1)) short.push((await removeStep(A.ctx, extra, s.id)).short);
    expect([short[0], short.at(-1)]).toEqual([false, true]);
    b = await quizBoard(A.ctx, extra, "2026-12-20");
    expect(b.questions).toEqual([]);
    await saveQuizSettings(A.ctx, extra, { size: 10, days: [], positions: [] }, false);
    expect((await quizBoard(A.ctx, extra)).guide).toMatchObject({ enabled: false, days: [1], positions: ["Serveur"] });

    await saveQuizSettings(A.ctx, est, { ...settings, positions: ["CHEF DE RANG"] }, false);
    b = await quizBoard(A.ctx, est, "2026-12-20");
    expect([b.chosen, b.positions.length]).toEqual([["Chef de rang"], 3]);
  });
  it("la date de l'affiche suit sa version, pas les réglages du QCM (C05-084)", async () => {
    const old = new Date("2026-01-05T10:00:00Z");
    const G = schema.salesGuides;
    await db.update(G).set({ updatedAt: old }).where(eq(G.establishmentId, est));
    const before = await salesGuide(A.ctx, est);
    await saveQuizSettings(A.ctx, est, settings, false);
    await redrawQuiz(A.ctx, est);
    const step = before.steps[0]!;
    await saveStep(A.ctx, est, step, step.id);
    expect(await salesGuide(A.ctx, est)).toMatchObject({ version: before.version, updatedAt: old });
    await saveStep(A.ctx, est, { ...step, instruction: `${step.instruction} Merci.` }, step.id);
    const after = await salesGuide(A.ctx, est);
    expect(after.version).toBe(before.version + 1);
    expect(after.updatedAt!.getTime()).toBeGreaterThan(old.getTime());
  });
  it("rien dans Mon espace sans activation ; la note d'information d'abord", async () => {
    expect(await myQuizStatus(A.ctx, NOON)).toBeNull();
    await saveQuizSettings(A.ctx, est, settings, true, db, "2026-12-21");
    expect(await myQuizStatus(A.ctx, NOON)).toBeNull();
    // C05-098 : aucune note envoyée, la page ne renvoie pas vers des documents vides.
    expect((await myQuiz(A.ctx, NOON))?.state).toBe("sans_note");
    expect((await quizNotePdf(A.ctx, est)).length).toBeGreaterThan(1000);
    // C05-127 : sans boîte d'envoi, l'écran le dit au lieu de proposer un envoi qui sera refusé.
    expect((await quizBoard(A.ctx, est)).mailReady).toBe(false);
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Bistrot Ventes", appPassword: "abcdabcdabcdabcd" },
      "https://altair.exemple.test",
    );
    expect((await quizBoard(A.ctx, est)).mailReady).toBe(true);
    expect(await sendQuizNotes(A.ctx, est)).toMatchObject({ sent: 2, left: [], noMail: [] });
    expect(await sendQuizNotes(A.ctx, est)).toMatchObject({ sent: 0, left: [], noMail: [] });
    expect((await myQuizStatus(A.ctx, NOON))?.state).toBe("note");
    expect((await myQuiz(A.ctx, NOON))?.state).toBe("note");
    await db
      .update(schema.signatureRequests)
      .set({ status: "signe", signedAt: NOON })
      .where(eq(schema.signatureRequests.kind, "note_qcm"));
  });
  let first: string;
  it("ouvert pendant le service pointé seulement, sans la bonne réponse", async () => {
    // Un collègue a pointé : le restaurant utilise la pointeuse, Lina n'est pas en service.
    await punch(noa, "in", new Date("2026-12-21T09:00:00Z"));
    expect((await myQuizStatus(A.ctx, NOON))?.state).toBe("attente");
    expect((await myQuiz(A.ctx, NOON))?.state).toBe("attente");
    await punch(lina, "in", new Date("2026-12-21T09:30:00Z"));
    const q = await myQuiz(A.ctx, NOON);
    if (q?.state !== "ouvert") throw new Error(`état ${q?.state}`);
    first = q.quizId;
    expect(q.questions).toHaveLength(10);
    expect(Object.keys(q.questions[0]!).sort()).toEqual(["answers", "text"]);
    expect(await myQuiz(A.ctx, NOON)).toEqual(q);
    await expect(submitMyQuiz(A.ctx, q.quizId, [0, 1], NOON)).rejects.toThrow(/toutes les questions/);
    await punch(lina, "break_start", new Date("2026-12-21T10:55:00Z"));
    await expect(submitMyQuiz(A.ctx, q.quizId, Array(10).fill(0), NOON)).rejects.toThrow(/pendant votre service/);
    await punch(lina, "break_end", new Date("2026-12-21T10:58:00Z"));
  });
  it("note calculée par le serveur, une seule fois, correction après coup", async () => {
    const [quiz] = await db.select().from(schema.salesQuizzes).where(eq(schema.salesQuizzes.id, first));
    const q = await myQuiz(A.ctx, NOON);
    if (q?.state !== "ouvert") throw new Error("fermé");
    const good = new Map(quiz!.questions.map((x) => [x.text, x.answers[0]!]));
    // Sept bonnes réponses sur dix.
    const choices = q.questions.map((x, i) => {
      const right = x.answers.indexOf(good.get(x.text)!);
      return i < 7 ? right : (right + 1) % 4;
    });
    expect(await submitMyQuiz(A.ctx, first, choices, NOON)).toEqual({ mark: 14 });
    await expect(submitMyQuiz(A.ctx, first, choices, NOON)).rejects.toThrow(/déjà répondu/);
    const done = await myQuiz(A.ctx, NOON);
    if (done?.state !== "fait") throw new Error("pas rendu");
    expect([done.mark, done.correct, done.review.filter((r) => !r.ok).length]).toEqual([14, 7, 3]);
    const { result } = await quizResults(A.ctx, est, null, NOON);
    expect(result).toMatchObject({ day: "2026-12-21", average: 14, averageBefore: null, answers: 1, expected: 2 });
    expect(result!.rows.map((r) => [r.name, r.mark])).toEqual([
      ["Lina Fictif", 14],
      ["Noa Fictif", null],
    ]);
    // La note n'est pas gardée dans le journal, qui ne s'efface pas.
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "sales_quiz.answer"), eq(schema.auditLog.entityId, first)));
    expect(JSON.stringify(log!.after)).not.toMatch(/14|correct/);
  });
  it("après minuit, le service du dimanche soir n'est pas déjà passé au QCM du lundi (C05-030)", async () => {
    expect(await myQuizStatus(A.ctx, new Date("2026-12-27T23:30:00Z"))).toMatchObject({
      state: "fait",
      day: "2026-12-21",
    });
  });
  it("le QCM suivant s'ouvre le jour choisi et garde ses questions même si une étape change", async () => {
    const next = new Date("2026-12-28T11:00:00Z");
    await punch(lina, "in", new Date("2026-12-28T09:00:00Z"), "2026-12-28");
    const q = await myQuiz(A.ctx, next);
    if (q?.state !== "ouvert") throw new Error("fermé");
    expect(q.quizId).not.toBe(first);
    expect(q.history).toEqual([{ day: "2026-12-21", mark: 14 }]);
    await saveStep(A.ctx, est, { title: "Bonjour", timing: "", instruction: "On salue.", phrase: "" }, "accueil");
    expect(await myQuiz(A.ctx, next)).toEqual(q);
    await expect(submitMyQuiz(A.ctx, first, Array(10).fill(0), next)).rejects.toThrow(/terminé/);
    await submitMyQuiz(A.ctx, q.quizId, Array(10).fill(0), next);
    const r = (await quizResults(A.ctx, est, null, next)).result!;
    expect([r.averageBefore, r.series.length, r.rows[0]!.before]).toEqual([14, 2, 14]);
    expect((await quizResults(A.ctx, est, "2026-12-21", next)).result!.expected).toBe(1);
    // C05-148 : seul le dernier QCM annonce ce que le prochain reprendra.
    expect([r.coming, r.toReview?.next]).toEqual([true, true]);
    const older = (await quizResults(A.ctx, est, "2026-12-21", next)).result!;
    expect([older.coming, older.toReview?.next]).toEqual([false, false]);
    // Noa n'a pas travaillé depuis ce QCM : ni en faute, ni compté (C05-109).
    const waits = async () => {
      const x = (await quizResults(A.ctx, est, null, next)).result!;
      return [x.expected, x.rows.map((row) => row.waiting)];
    };
    expect(await waits()).toEqual([1, [null, "repos"]]);
    const R = schema.signatureRequests;
    const noas = and(eq(R.kind, "note_qcm"), eq(R.employeeId, noa));
    await db.update(R).set({ status: "en_attente", signedAt: null }).where(noas);
    expect(await waits()).toEqual([1, [null, "note"]]);
    // Demande annulée ou jamais partie : c'est à la direction d'envoyer, pas au salarié de signer (C05-128).
    await db.update(R).set({ status: "annule" }).where(noas);
    expect(await waits()).toEqual([1, [null, "envoi"]]);
    await db.update(R).set({ status: "signe", signedAt: NOON }).where(noas);
  });
  it("sans pointeuse, le shift du planning publié fait foi", async () => {
    const at = new Date("2027-01-25T11:00:00Z");
    expect((await myQuizStatus(A.ctx, at))?.state).toBe("attente");
    const org = { organizationId: A.ctx.organizationId, establishmentId: est };
    await db.insert(schema.shifts).values({
      ...org,
      employeeId: lina,
      team: "Salle",
      date: "2027-01-25",
      startTime: "10:00",
      endTime: "15:00",
      createdBy: A.ctx.userId,
    } as never);
    expect((await myQuizStatus(A.ctx, at))?.state).toBe("attente");
    await db.insert(schema.planningWeeks).values({ ...org, weekStart: "2027-01-25", publishedAt: at });
    expect((await myQuizStatus(A.ctx, at))?.state).toBe("ouvert");
    expect((await myQuizStatus(A.ctx, new Date("2027-01-25T15:00:00Z")))?.state).toBe("attente");
    // C02-111 : brouillon de son équipe, puis absence posée le jour même.
    const week = and(eq(schema.planningWeeks.establishmentId, est), eq(schema.planningWeeks.weekStart, "2027-01-25"));
    await db
      .update(schema.planningWeeks)
      .set({ publishedTeams: ["Cuisine"] })
      .where(week);
    expect((await myQuizStatus(A.ctx, at))?.state).toBe("attente");
    await db.update(schema.planningWeeks).set({ publishedTeams: null }).where(week);
    const [sick] = await db
      .insert(schema.planningAbsences)
      .values({
        organizationId: org.organizationId,
        employeeId: lina,
        date: "2027-01-25",
        kind: "maladie",
        createdBy: A.ctx.userId,
      } as never)
      .returning();
    expect((await myQuizStatus(A.ctx, at))?.state).toBe("attente");
    await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.id, sick!.id));
    expect((await myQuizStatus(A.ctx, at))?.state).toBe("ouvert");
  });
  it("sans pointeuse, un salarié absent du planning publié n'est pas en faute (C05-149)", async () => {
    const waits = async (at: string) => {
      const { result } = await quizResults(A.ctx, est, null, new Date(at));
      return [result!.day, result!.expected, result!.rows.map((x) => [x.name, noAnswerLabel(x.waiting)])];
    };
    expect((await myQuiz(A.ctx, new Date("2027-01-25T11:00:00Z")))?.state).toBe("ouvert");
    const lines = (l: string) => [
      ["Lina Fictif", l],
      ["Noa Fictif", "Pas prévu au planning"],
    ];
    expect(await waits("2027-01-25T11:00:00Z")).toEqual(["2027-01-25", 1, lines("Pas répondu")]);
    // Avant l'heure du service, personne n'a encore pu l'ouvrir.
    expect(await waits("2027-01-25T08:00:00Z")).toEqual(["2027-01-25", 0, lines("Pas prévu au planning")]);
  });
  it("un QCM reste consultable tant qu'il est gardé, même le centième (C05-147)", async () => {
    const extra = Array.from({ length: 80 }, (_, i) => addDays("2026-09-01", i));
    const [q] = await db.select().from(schema.salesQuizzes).where(eq(schema.salesQuizzes.id, first));
    const { id: _id, ...copy } = q!;
    await db.insert(schema.salesQuizzes).values(extra.map((day) => ({ ...copy, day })));
    const r = await quizResults(A.ctx, est, "2026-09-01");
    expect([r.days.length > 80, r.result!.day]).toEqual([true, "2026-09-01"]);
    await db.delete(schema.salesQuizzes).where(inArray(schema.salesQuizzes.day, extra));
  });
  it("sans question à poser, pas de « QCM à faire » qui mène à une page vide", async () => {
    const at = new Date("2027-01-25T11:00:00Z");
    const guide = eq(schema.salesGuides.establishmentId, est);
    const [kept] = await db.select().from(schema.salesGuides).where(guide);
    await db.delete(schema.salesQuizzes).where(eq(schema.salesQuizzes.day, "2027-01-25"));
    await db.update(schema.salesGuides).set({ steps: [], quizCustom: [] }).where(guide);
    expect(await myQuiz(A.ctx, at)).toBeNull();
    expect(await myQuizStatus(A.ctx, at)).toBeNull();
    await db.update(schema.salesGuides).set({ steps: kept!.steps, quizCustom: kept!.quizCustom }).where(guide);
    expect((await myQuizStatus(A.ctx, at))?.state).toBe("ouvert");
  });
  it("arrêté : plus rien dans Mon espace ; notes effacées après 12 mois", async () => {
    await saveQuizSettings(A.ctx, est, settings, false);
    expect(await myQuizStatus(A.ctx, NOON)).toBeNull();
    expect(await purgeOldQuizzes(new Date("2027-12-20T12:00:00Z"))).toBe(0);
    expect(await purgeOldQuizzes(new Date("2027-12-23T12:00:00Z"))).toBe(1);
    expect(await db.select().from(schema.salesQuizAnswers)).toHaveLength(1);
    // Le 29 février 2028, douze mois plus tôt est le 28 février : rien n'est effacé un jour trop tôt (C16-293).
    const [q] = await db.select().from(schema.salesQuizzes).limit(1);
    await db.update(schema.salesQuizzes).set({ day: "2027-02-28" }).where(eq(schema.salesQuizzes.id, q!.id));
    expect(await purgeOldQuizzes(new Date("2028-02-29T12:00:00Z"))).toBe(0);
    expect(await purgeOldQuizzes(new Date("2028-03-01T12:00:00Z"))).toBe(1);
  });
});
