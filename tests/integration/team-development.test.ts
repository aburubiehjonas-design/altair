import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract, createEmployee, recordDpae } from "@/lib/services/team/team";
import {
  TalentError,
  addCandidate,
  addOnboardingStep,
  addSkill,
  addTraining,
  archiveOnboardingStep,
  cancelReview,
  completeTraining,
  createOpening,
  deleteCandidate,
  hireCandidate,
  installDefaultSkills,
  listCandidates,
  listOnboardingSteps,
  listOnboardings,
  listOpenings,
  listTrainings,
  moveCandidate,
  planReview,
  purgeExpiredCandidates,
  recordReview,
  reviewBoard,
  saveReviewSheet,
  setOnboardingItemDone,
  signReviewSheet,
  startReviewNow,
  getReview,
  setSkillLevel,
  skillMatrix,
  startOnboarding,
  teamDevelopmentTile,
} from "@/lib/services/team/team-development";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const TODAY = "2026-12-01";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, estB: string;
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Talents");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Talents SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Talents Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Talents Lyon" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("recrutement", () => {
  let opening: string, cand: string;
  it("poste, candidat, étapes ; un autre tenant ne voit rien", async () => {
    opening = (
      await createOpening(A.ctx, {
        establishmentId: est,
        title: "Chef de rang",
        team: "Salle",
        contractKind: "cdi",
        weeklyHours: "39",
      })
    ).id;
    cand = (
      await addCandidate(A.ctx, {
        establishmentId: est,
        jobOpeningId: opening,
        firstName: "Inès",
        lastName: "Durand",
        email: "ines@example.test",
        source: "indeed",
      })
    ).id;
    await addCandidate(A.ctx, {
      establishmentId: est,
      jobOpeningId: opening,
      firstName: "Paul",
      lastName: "Leroy",
      source: "spontanee",
    });
    await moveCandidate(A.ctx, cand, "entretien");
    const list = await listCandidates(A.ctx, [est], {}, TODAY);
    expect(list.rows).toHaveLength(2);
    expect(list.stats.byStage.entretien).toBe(1);
    expect(list.stats.averageDaysToHire).toBeNull();
    const [o] = await listOpenings(A.ctx, [est]);
    expect(o).toMatchObject({ title: "Chef de rang", candidates: 2, inProgress: 2 });
    expect((await listCandidates(B.ctx, [est])).rows).toHaveLength(0); // filtré par organisation
    await expect(moveCandidate(B.ctx, cand, "refuse")).rejects.toBeInstanceOf(TalentError);
    expect((await listCandidates(B.ctx, [estB])).rows).toHaveLength(0);
  });

  it("un poste d'un autre établissement est refusé ; un salarié ne peut pas recruter", async () => {
    await expect(
      addCandidate(A.ctx, { establishmentId: est2, jobOpeningId: opening, firstName: "X", lastName: "Y" }),
    ).rejects.toThrow("autre établissement");
    await expect(
      addCandidate(as("staff"), { establishmentId: est, firstName: "X", lastName: "Y" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(moveCandidate(A.ctx, cand, "embauche")).rejects.toThrow("Embaucher");
  });

  it("embauche : fiche salarié, poste pourvu, parcours d'intégration démarré", async () => {
    const r = await hireCandidate(A.ctx, cand, { team: "Salle", startDate: "2026-12-07" });
    const [emp] = await db.select().from(schema.employees).where(eq(schema.employees.id, r.employeeId));
    expect(emp).toMatchObject({
      firstName: "Inès",
      lastName: "Durand",
      email: "ines@example.test",
      team: "Salle",
      establishmentId: est,
    });
    const [o] = await db.select().from(schema.jobOpenings).where(eq(schema.jobOpenings.id, opening));
    expect(o!.status).toBe("pourvu");
    expect(r.onboardingItems).toBeGreaterThan(5);
    const items = await db
      .select()
      .from(schema.onboardingItems)
      .where(eq(schema.onboardingItems.employeeId, r.employeeId));
    expect(items.find((i) => i.autoCheck === "dpae")!.dueOn).toBe("2026-12-06");
    await expect(hireCandidate(A.ctx, cand, { team: "Salle", startDate: "2026-12-07" })).rejects.toThrow(
      "déjà embauché",
    );
    await expect(deleteCandidate(A.ctx, cand)).rejects.toThrow("embauché");
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, cand), eq(schema.auditLog.action, "candidate.hire")));
    expect(a).toBeTruthy();
  });

  it("candidatures non retenues effacées après 2 ans sans contact (CNIL), jamais les embauchés", async () => {
    const old = await addCandidate(A.ctx, { establishmentId: est, firstName: "Ancien", lastName: "Candidat" });
    await moveCandidate(A.ctx, old.id, "refuse", "Pas de disponibilité le soir");
    await db
      .update(schema.candidates)
      .set({ lastContactAt: new Date("2024-11-15T10:00:00Z") })
      .where(eq(schema.candidates.id, old.id));
    expect((await listCandidates(A.ctx, [est], { closed: true }, TODAY)).expired).toBe(1);
    expect(await purgeExpiredCandidates(A.ctx, [est], TODAY)).toBe(1);
    expect((await listCandidates(A.ctx, [est], { closed: true }, TODAY)).rows.map((r) => r.firstName).sort()).toEqual([
      "Inès",
      "Paul",
    ]);
  });
});

describe("intégration", () => {
  it("modèle par défaut enregistré à la première utilisation, modifiable", async () => {
    const steps = await listOnboardingSteps(A.ctx);
    expect(steps.saved).toBe(true); // enregistré par l'embauche ci-dessus
    const added = await addOnboardingStep(A.ctx, {
      label: "Formation au logiciel de caisse",
      dayOffset: 2,
      team: "Salle",
    });
    await archiveOnboardingStep(A.ctx, added.id);
    expect((await listOnboardingSteps(A.ctx)).steps.some((s) => s.label.includes("caisse"))).toBe(false);
  });

  it("étapes cochées automatiquement depuis les autres modules (DPAE, formation hygiène), jamais décochées", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Nora",
      birthName: "Petit",
    });
    const c = await addContract(A.ctx, e.id, {
      kind: "cdi",
      startDate: "2026-11-20",
      position: "Commis",
      weeklyHours: "35",
      hourlyRateGross: "12,50",
    });
    expect(await startOnboarding(A.ctx, e.id, "2026-11-20")).toBeGreaterThan(5);
    let board = await listOnboardings(A.ctx, [est], TODAY);
    let mine = board.inProgress.find((x) => x.employee.id === e.id)!;
    expect(mine.items.find((i) => i.autoCheck === "dpae")!.doneAt).toBeNull();
    expect(mine.progress.late).toBeGreaterThan(0);
    await recordDpae(A.ctx, c.id, { status: "enregistree", declaredOn: "2026-11-19" });
    board = await listOnboardings(A.ctx, [est], TODAY);
    mine = board.inProgress.find((x) => x.employee.id === e.id)!;
    expect(mine.items.find((i) => i.autoCheck === "dpae")).toMatchObject({ doneHow: "auto" });
    const manual = mine.items.find((i) => !i.autoCheck)!;
    await setOnboardingItemDone(A.ctx, manual.id, true);
    await expect(setOnboardingItemDone(as("manager", [est2]), manual.id, false)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    const [it] = await db.select().from(schema.onboardingItems).where(eq(schema.onboardingItems.id, manual.id));
    expect(it).toMatchObject({ doneHow: "manuel", doneBy: A.ctx.userId });
  });
});

describe("formations", () => {
  let emp: string;
  it("échéance SST proposée (24 mois), attestation rangée dans les documents du salarié", async () => {
    emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Léa", birthName: "Morel" }))
      .id;
    const pdf = new TextEncoder().encode("%PDF-1.4\n%fictif\n");
    const t = await addTraining(
      A.ctx,
      { employeeId: emp, title: "SST", category: "sst", status: "realisee", doneOn: "2024-12-20", hours: "14" },
      { fileName: "sst.pdf", bytes: pdf },
    );
    expect(t.validUntil).toBe("2026-12-20");
    const [f] = await db.select().from(schema.employeeFiles).where(eq(schema.employeeFiles.id, t.fileId!));
    expect(f).toMatchObject({ category: "formation", employeeId: emp });
    const l = await listTrainings(A.ctx, [est], TODAY);
    expect(l.rows.find((r) => r.id === t.id)!.state).toBe("a_renouveler");
    expect(l.summary).toMatchObject({ soon: 1, expired: 0, hours: "14.00" });
  });

  it("formation prévue puis faite : le recyclage efface l'alerte de l'ancienne", async () => {
    const p = await addTraining(A.ctx, {
      employeeId: emp,
      title: "SST",
      category: "sst",
      status: "prevue",
      plannedOn: "2026-12-15",
    });
    expect((await listTrainings(A.ctx, [est], TODAY)).summary.planned).toBe(1);
    await completeTraining(A.ctx, p.id, "2026-12-15");
    const l = await listTrainings(A.ctx, [est], "2026-12-16");
    expect(l.rows.find((r) => r.id === p.id)).toMatchObject({ validUntil: "2028-12-15", state: "a_jour" });
    expect(l.summary.soon).toBe(0);
    await expect(addTraining(A.ctx, { employeeId: emp, title: "Hygiène", status: "realisee" })).rejects.toThrow();
  });
});

describe("entretiens", () => {
  it("échéances par salarié, planification, compte rendu ; réservé à team.manage", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Omar",
      birthName: "Garcia",
    });
    await addContract(A.ctx, e.id, {
      kind: "cdi",
      startDate: "2025-06-01",
      position: "Cuisinier",
      weeklyHours: "39",
      hourlyRateGross: "13",
    });
    let b = await reviewBoard(A.ctx, [est], TODAY);
    const row = b.rows.find((r) => r.employee.id === e.id)!;
    expect(row.due[0]).toMatchObject({ kind: "professionnel", dueOn: "2026-06-01", late: true, planned: null });
    expect(b.late).toBeGreaterThanOrEqual(1);
    const p = await planReview(A.ctx, { employeeId: e.id, kind: "professionnel", scheduledOn: "2026-12-10" });
    b = await reviewBoard(A.ctx, [est], TODAY);
    expect(b.rows.find((r) => r.employee.id === e.id)!.due[0]!.planned!.id).toBe(p.id);
    await recordReview(
      A.ctx,
      { reviewId: p.id },
      { doneOn: "2026-12-10", summary: "Souhaite évoluer vers chef de partie.", trainingWishes: "Pâtisserie" },
    );
    b = await reviewBoard(A.ctx, [est], "2026-12-11");
    expect(b.rows.find((r) => r.employee.id === e.id)!.due[0]).toMatchObject({ dueOn: "2030-12-10", late: false });
    await expect(cancelReview(A.ctx, p.id)).rejects.toThrow("prévu");
    await expect(reviewBoard(as("chef"), [est], TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      planReview(A.ctx, { employeeId: e.id, kind: "annuel", scheduledOn: "2026-12-20", reviewerId: B.userId }),
    ).rejects.toThrow("membre");
  });

  it("fiche signée à l'écran (v0.389) : 5 points obligatoires, deux signatures, PDF rangé dans le dossier, plus modifiable", async () => {
    const e = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Fictive",
    });
    await addContract(A.ctx, e.id, {
      kind: "cdi",
      startDate: "2025-03-01",
      position: "Serveuse",
      weeklyHours: "35",
      hourlyRateGross: "12.50",
    });
    const id = await startReviewNow(A.ctx, e.id, "professionnel", TODAY);
    await saveReviewSheet(A.ctx, id, { competences: "Service, accueil", checks: {} });
    expect((await getReview(A.ctx, id))!.competences).toBe("Service, accueil");
    // PNG 40×20 minimal (en-tête IHDR suffisant pour le contrôle de taille côté service : octets déjà vérifiés par l'action).
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const pdf = async () => new Uint8Array(Buffer.from("%PDF-1.4\n%fictif\n"));
    const full = {
      competences: "Service, accueil",
      career: "Serveuse depuis mars 2025",
      trainingWishes: "Vins",
      evolutionWishes: "Chef de rang",
      checks: { cpf: true },
    };
    await expect(
      signReviewSheet(A.ctx, id, { ...full, checks: {} }, { employee: png, reviewer: png }, pdf, TODAY),
    ).rejects.toThrow("CPF");
    await expect(signReviewSheet(A.ctx, id, full, { employee: null, reviewer: png }, pdf, TODAY)).rejects.toThrow(
      "salarié",
    );
    const fileId = await signReviewSheet(A.ctx, id, full, { employee: png, reviewer: png }, pdf, TODAY);
    const rv = (await getReview(A.ctx, id))!;
    expect(rv).toMatchObject({ status: "realise", doneOn: TODAY, fileId });
    expect(rv.employeeSignedAt).not.toBeNull();
    const [f] = await db.select().from(schema.employeeFiles).where(eq(schema.employeeFiles.id, fileId));
    expect(f).toMatchObject({ employeeId: e.id, category: "entretien" });
    await expect(saveReviewSheet(A.ctx, id, full)).rejects.toThrow("signée");
    await expect(recordReview(A.ctx, { reviewId: id }, { doneOn: TODAY, summary: "Modif" })).rejects.toThrow("signée");
    await expect(startReviewNow(B.ctx, e.id, "professionnel", TODAY)).rejects.toBeInstanceOf(TalentError);
  });
});

describe("compétences", () => {
  it("référentiel proposé, niveaux, couverture fragile", async () => {
    expect(await installDefaultSkills(A.ctx)).toBe(12);
    expect(await installDefaultSkills(A.ctx)).toBe(0);
    await expect(addSkill(A.ctx, { name: "poste chaud" })).rejects.toThrow("existe déjà");
    const m0 = await skillMatrix(A.ctx, [est], "Cuisine");
    const chaud = m0.skills.find((s) => s.name === "Poste chaud")!;
    const cooks = m0.employees;
    expect(cooks.length).toBeGreaterThanOrEqual(2);
    await setSkillLevel(A.ctx, cooks[0]!.id, chaud.id, 3, TODAY);
    let m = await skillMatrix(A.ctx, [est], "Cuisine");
    expect(m.skills.find((s) => s.id === chaud.id)!.coverage).toMatchObject({ autonomous: 1, fragile: true });
    await setSkillLevel(A.ctx, cooks[1]!.id, chaud.id, 4, TODAY);
    m = await skillMatrix(A.ctx, [est], "Cuisine");
    expect(m.skills.find((s) => s.id === chaud.id)!.coverage).toMatchObject({
      autonomous: 2,
      referents: 1,
      fragile: false,
    });
    expect(m.level(cooks[1]!.id, chaud.id)).toBe(4);
    await expect(setSkillLevel(A.ctx, cooks[0]!.id, chaud.id, 7)).rejects.toThrow("0 à 4");
    await expect(setSkillLevel(B.ctx, cooks[0]!.id, chaud.id, 2)).rejects.toThrow("introuvable");
  });
});

describe("tuile d'accueil", () => {
  it("résume recrutement, intégration, formations, entretiens ; null sans team.view", async () => {
    const t = await teamDevelopmentTile(A.ctx, [est], TODAY);
    expect(t).toMatchObject({ candidates: 1, openings: 0 });
    expect(t!.onboardingOpen).toBeGreaterThanOrEqual(2);
    expect(t!.reviewsLate).not.toBeNull();
    expect(await teamDevelopmentTile(as("staff"), [est], TODAY)).toBeNull();
    expect((await teamDevelopmentTile(as("chef"), [est], TODAY))!.reviewsLate).toBeNull();
  });
});
