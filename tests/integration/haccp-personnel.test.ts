import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { runHygieneTrainingReminders } from "@/lib/services/haccp/hygiene-training-reminders";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { setEmployeeArchived } from "@/lib/services/team/team-depart";
import {
  personneDejaConnue,
  personnesRetirees,
  addHygieneProof,
  hygieneProofFile,
  hygieneSignatureImage,
  personnelBoard,
  setHygieneRenewal,
  signHygieneRules,
} from "@/lib/services/haccp/haccp-personnel";
import { listTrainings } from "@/lib/services/team/team-development";
import { HYGIENE_RULES_VERSION } from "@/lib/haccp/personnel";
import { HaccpError } from "@/lib/haccp/errors";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { testPngDataUrl } from "../fixtures/png";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const TODAY = "2026-12-13";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, nora: string, leo: string, other: string;
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});

const pngDataUrl = () => testPngDataUrl(200, 80);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Hygiene");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Hygiène SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Hygiène Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Hygiène Lyon" })).id;
  nora = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Nora", birthName: "Petit" }))
    .id;
  leo = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Léo", birthName: "Martin" }))
    .id;
  other = (await createEmployee(A.ctx, { establishmentId: est2, team: "Cuisine", firstName: "Ana", birthName: "Roy" }))
    .id;
});
afterAll(async () => {
  await pool.end();
});

describe("HACCP › Personnel", () => {
  it("sans formation : rouge, tout le monde à signer", async () => {
    const b = await personnelBoard(A.ctx, est, TODAY);
    expect(b.rows.map((r) => r.name).sort()).toEqual(["Léo Martin", "Nora Petit"]);
    expect(b.status).toMatchObject({ tone: "danger", missingTraining: true, trained: 0 });
    expect(b.status.toSign).toHaveLength(2);
  });

  it("attestation photographiée : formation du module Équipe + document du salarié, rappel choisi", async () => {
    const t = await addHygieneProof(
      A.ctx,
      {
        establishmentId: est,
        employeeId: nora,
        proof: "formation_14h",
        doneOn: "2025-03-10",
        renewYears: 5,
        provider: "Organisme fictif",
      },
      { fileName: "photo.jpg", bytes: JPEG },
    );
    expect(t).toMatchObject({ category: "hygiene", status: "realisee", validUntil: "2030-03-10", hours: "14.00" });
    const [f] = await db.select().from(schema.employeeFiles).where(eq(schema.employeeFiles.id, t.fileId!));
    expect(f).toMatchObject({ category: "formation", mime: "image/jpeg", employeeId: nora });
    expect((await listTrainings(A.ctx, [est], TODAY)).rows.some((r) => r.id === t.id)).toBe(true);
    expect((await hygieneProofFile(A.ctx, t.id))?.mime).toBe("image/jpeg");
    const b = await personnelBoard(A.ctx, est, TODAY);
    expect(b.status).toMatchObject({ trained: 1, missingTraining: false, withoutProof: 0, tone: "warning" });
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, t.id));
    expect(audit?.action).toBe("haccp.hygiene_training.create");
    // Rappel modifié, puis retiré.
    await setHygieneRenewal(A.ctx, est, t.id, "2026-12-20");
    expect((await personnelBoard(A.ctx, est, TODAY)).status.renewals).toEqual([
      { employeeId: nora, name: "Nora Petit", validUntil: "2026-12-20", state: "a_renouveler" },
    ]);
    expect(await setHygieneRenewal(A.ctx, est, t.id, null)).toBe(true);
    expect(await setHygieneRenewal(A.ctx, est, t.id, null)).toBe(false); // C01-348 : rien à retirer
    expect((await personnelBoard(A.ctx, est, TODAY)).status.renewals).toEqual([]);
    await expect(setHygieneRenewal(A.ctx, est, t.id, "2024-01-01")).rejects.toBeInstanceOf(HaccpError);
    await expect(setHygieneRenewal(A.ctx, est, t.id, "2062-01-01")).rejects.toThrow("vérifiez l'année");
  });

  it("C01-313 : « Me le rappeler à une date » envoie « date », la date choisie est gardée", async () => {
    const base = { establishmentId: est2, employeeId: other, doneOn: "2025-03-10" };
    await expect(addHygieneProof(A.ctx, { ...base, renewYears: "date", renewOn: "" }, null)).rejects.toThrow(
      "Choisissez la date du rappel",
    );
    // C01-523 : 1950 ou 2062 tapé pour l'année.
    await expect(addHygieneProof(A.ctx, { ...base, doneOn: "1950-01-01" }, null)).rejects.toThrow("vérifiez l'année");
    await expect(addHygieneProof(A.ctx, { ...base, renewYears: "date", renewOn: "2062-01-15" }, null)).rejects.toThrow(
      "vérifiez l'année",
    );
    expect(await addHygieneProof(A.ctx, { ...base, renewYears: "date", renewOn: "2029-01-15" }, null)).toMatchObject({
      validUntil: "2029-01-15",
    });
  });

  it("refus : salarié d'un autre établissement, fichier non reconnu, équipe sans droit de gestion, autre organisation", async () => {
    await expect(
      addHygieneProof(A.ctx, { establishmentId: est, employeeId: other, doneOn: "2025-01-01" }, null),
    ).rejects.toBeInstanceOf(HaccpError);
    await expect(
      addHygieneProof(
        A.ctx,
        { establishmentId: est, employeeId: leo, doneOn: "2025-01-01" },
        { fileName: "x.exe", bytes: new Uint8Array([1, 2, 3, 4]) },
      ),
    ).rejects.toThrow("Format");
    await expect(
      addHygieneProof(as("staff"), { establishmentId: est, employeeId: leo, doneOn: "2025-01-01" }, null),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(personnelBoard(B.ctx, est, TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(personnelBoard(as("manager", [est2]), est, TODAY)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("l'équipe signe les règles à l'écran (rôle cuisine) ; texte et signature gardés", async () => {
    await expect(
      signHygieneRules(as("cuisine"), { establishmentId: est, employeeId: leo, drawing: pngDataUrl(), agreed: false }),
    ).rejects.toThrow("Cochez");
    await expect(
      signHygieneRules(as("cuisine"), { establishmentId: est, employeeId: leo, drawing: "", agreed: true }),
    ).rejects.toThrow("Signez");
    const r = await signHygieneRules(
      as("cuisine"),
      { establishmentId: est, employeeId: leo, drawing: pngDataUrl(), agreed: true },
      { ip: "203.0.113.1", userAgent: "tablette" },
    );
    expect(r.name).toBe("Léo Martin");
    const [sig] = await db.select().from(schema.hygieneRuleSignatures).where(eq(schema.hygieneRuleSignatures.id, r.id));
    expect(sig).toMatchObject({ rulesVersion: HYGIENE_RULES_VERSION, establishmentId: est, ip: "203.0.113.1" });
    expect(sig!.rulesText).toContain("Lavage des mains");
    expect(await hygieneSignatureImage(A.ctx, leo)).not.toBeNull();
    await signHygieneRules(A.ctx, { establishmentId: est, employeeId: nora, drawing: pngDataUrl(), agreed: true });
    const b = await personnelBoard(A.ctx, est, TODAY);
    expect(b.status).toMatchObject({ tone: "success", signed: 2, toSign: [] });
    await expect(
      signHygieneRules(as("cuisine"), { establishmentId: est, employeeId: other, drawing: pngDataUrl(), agreed: true }),
    ).rejects.toBeInstanceOf(HaccpError);
    await expect(hygieneSignatureImage(B.ctx, leo)).resolves.toBeNull();
    // C01-152 : muté dans un autre établissement, sa signature reste lisible par le responsable du nouveau.
    const { establishmentId: before } = (
      await db.select().from(schema.employees).where(eq(schema.employees.id, leo))
    )[0]!;
    const { establishmentId: there } = (
      await db.select().from(schema.employees).where(eq(schema.employees.id, other))
    )[0]!;
    await db.update(schema.employees).set({ establishmentId: there }).where(eq(schema.employees.id, leo));
    const chefThere = { ...as("cuisine"), establishmentIds: [there] };
    await expect(hygieneSignatureImage(chefThere, leo)).resolves.not.toBeNull();
    await db.update(schema.employees).set({ establishmentId: before }).where(eq(schema.employees.id, leo));
  });

  it("date de recyclage choisie : un rappel ce jour-là, réglé quand la formation est refaite (C16-118)", async () => {
    const N = schema.notifications,
      T = schema.employeeTrainings;
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const bell = () =>
      db
        .select()
        .from(N)
        .where(and(eq(N.kind, "formation_hygiene"), isNull(N.readAt)));
    await db.delete(T);
    const row = {
      organizationId: A.org.id,
      category: "hygiene",
      title: "Formation hygiène",
      status: "realisee",
      createdBy: A.userId,
    };
    const [t] = await db
      .insert(T)
      .values({ ...row, employeeId: nora, doneOn: "2024-01-10", validUntil: day(5) })
      .returning();
    expect(await runHygieneTrainingReminders()).toBe(0);
    await setHygieneRenewal(A.ctx, est, t!.id, day(-1));
    expect(await runHygieneTrainingReminders(new Date(), { hour: 3 })).toBe(0);
    // Contrat fini, fiche encore active : personne n'est rappelé pour un salarié parti (C06-206).
    const C = schema.employeeContracts;
    const [ended] = await db
      .insert(C)
      .values({
        organizationId: A.org.id,
        employeeId: nora,
        kind: "cdd",
        startDate: day(-90),
        endDate: day(-2),
        position: "Cuisine",
        createdBy: A.ctx.userId,
      })
      .returning();
    expect(await runHygieneTrainingReminders()).toBe(0);
    await db.delete(C).where(eq(C.id, ended!.id));
    // Accès arrêté : rien n'est contrôlé, et le jour n'est pas compté comme déjà fait à la réouverture (C16-169).
    await accesArrete(A.org.id, true);
    expect(await runHygieneTrainingReminders()).toBe(0);
    await accesArrete(A.org.id, false);
    const both = await Promise.all([runHygieneTrainingReminders(), runHygieneTrainingReminders()]);
    expect(both[0]! + both[1]!).toBe(1);
    await settleSolvedAlerts();
    const list = await bell();
    expect(list).toHaveLength(1);
    expect(list[0]!.title).toBe("Formation hygiène à renouveler : Nora Petit");
    expect(list[0]!.href).toBe(`/haccp/personnel?e=${est}`);
    await db.insert(T).values({ ...row, employeeId: nora, doneOn: day(-1) });
    await settleSolvedAlerts();
    expect(await bell()).toHaveLength(0);
  });

  it("recrue formée qui n'est pas encore arrivée : au tableau, mais elle ne remplit pas l'obligation (C12-176)", async () => {
    const lieu = est2;
    const C = schema.employeeContracts;
    await db.insert(schema.employeeTrainings).values({
      organizationId: A.org.id,
      employeeId: other,
      category: "hygiene",
      title: "Formation hygiène",
      status: "realisee",
      doneOn: "2026-06-01",
      createdBy: A.userId,
    });
    const contrat = (startDate: string, endDate: string | null) =>
      db.insert(C).values({
        organizationId: A.org.id,
        employeeId: other,
        kind: "cdd",
        startDate,
        endDate,
        position: "Cuisine",
        createdBy: A.userId,
      });
    // Sans contrat saisi, rien ne dit qu'elle n'est pas là.
    expect((await personnelBoard(A.ctx, lieu, TODAY)).status).toMatchObject({ staff: 1, trained: 1 });
    await contrat("2027-01-04", null);
    const avant = await personnelBoard(A.ctx, lieu, TODAY);
    expect(avant.rows.map((r) => r.arrivesOn)).toEqual(["2027-01-04"]);
    expect(avant.status).toMatchObject({ staff: 0, trained: 0, tone: "danger" });
    expect((await personnelBoard(A.ctx, lieu, "2027-01-04")).status).toMatchObject({ staff: 1, trained: 1 });
    // Saisonnière de l'été dernier qui revient en janvier : absente aujourd'hui, présente pendant son contrat.
    await contrat("2026-07-01", "2026-08-31");
    expect((await personnelBoard(A.ctx, lieu, TODAY)).status.staff).toBe(0);
    expect((await personnelBoard(A.ctx, lieu, "2026-08-31")).status.staff).toBe(1);
  });
});

it("personne retirée par erreur : elle revient avec sa fiche, sans doublon (tour 161)", async () => {
  const p = { establishmentId: est, firstName: "Zoé", birthName: "Essai" };
  const { id } = await createEmployee(A.ctx, { ...p, team: "Cuisine" });
  const redite = { ...p, firstName: " zoe " };
  expect(await personneDejaConnue(A.ctx, redite)).toMatch(/Zoé Essai est déjà dans l'équipe/);
  expect(await personneDejaConnue(A.ctx, { ...p, birthName: "Autre" })).toBeNull();
  await setEmployeeArchived(A.ctx, id, true);
  expect((await personnesRetirees(A.ctx, est)).map((r) => r.name)).toContain("Zoé Essai");
  expect(await personneDejaConnue(A.ctx, redite)).toMatch(/touchez « Remettre »/);
  await expect(personnesRetirees(B.ctx, est)).rejects.toThrow();
  await expect(personnesRetirees({ ...A.ctx, role: "viewer" }, est)).rejects.toThrow();
  await setEmployeeArchived(A.ctx, id, false);
  expect((await personnesRetirees(A.ctx, est)).map((r) => r.name)).not.toContain("Zoé Essai");
});
