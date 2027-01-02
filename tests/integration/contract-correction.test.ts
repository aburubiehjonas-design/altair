import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { TeamError } from "@/lib/services/team/team-commun";
import {
  addContract,
  correctContract,
  deleteContract,
  endContract,
  recordDpae,
} from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { generateHrDocument, updateEmployer } from "@/lib/services/team/hr-documents";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Contrat saisi par erreur (v0.289) : corriger la date (ou tout champ) tant qu'il n'est pas signé, ou le supprimer. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const base = { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" } as const;
const C = schema.employeeContracts;
const contractsOf = async (id: string) => db.select().from(C).where(eq(C.employeeId, id)).orderBy(C.startDate);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Correction");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Correction SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Correction Paris" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      contract: { ...base, startDate: "2027-03-02" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("corriger la saisie d'un contrat (v0.289)", () => {
  it("date de début corrigée (demain → aujourd'hui), motif obligatoire, journal, droits et isolation", async () => {
    const [c] = await contractsOf(emp);
    await expect(
      correctContract(as("chef"), c!.id, { ...base, startDate: "2027-03-01", reason: "mauvaise date" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      correctContract(B.ctx, c!.id, { ...base, startDate: "2027-03-01", reason: "mauvaise date" }),
    ).rejects.toThrow(TeamError);
    await expect(correctContract(A.ctx, c!.id, { ...base, startDate: "2027-03-01", reason: "" })).rejects.toThrow(
      /motif/,
    );
    await correctContract(A.ctx, c!.id, { ...base, startDate: "2027-03-01", reason: "mauvaise date de début" });
    const [after] = await contractsOf(emp);
    expect(after).toMatchObject({ id: c!.id, startDate: "2027-03-01" });
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "contract.correct")));
    expect(log!.reason).toBe("mauvaise date de début");
  });

  it("fin de contrat saisie par erreur puis corrigée : le salarié revient dans les effectifs (C02-081)", async () => {
    const cdd = { ...base, kind: "cdd", cddReason: "accroissement" } as const;
    const id = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Noé",
        birthName: "Exemple",
        contract: { ...cdd, startDate: "2025-01-06", endDate: "2030-01-05" },
      })
    ).id;
    const archived = async () =>
      (await db.select().from(schema.employees).where(eq(schema.employees.id, id)))[0]!.archivedAt;
    const [c] = await contractsOf(id);
    await endContract(A.ctx, c!.id, { endDate: "2025-12-31", endReason: "fin_cdd" });
    expect(await archived()).not.toBeNull();
    // Une correction qui laisse le contrat terminé ne le fait pas revenir.
    const fix = { ...cdd, startDate: "2025-01-06", reason: "mauvaise date de fin" };
    await correctContract(A.ctx, c!.id, { ...fix, endDate: "2026-01-31" });
    expect(await archived()).not.toBeNull();
    await correctContract(A.ctx, c!.id, { ...fix, endDate: "2199-01-31" });
    expect(await archived()).toBeNull();
  });

  it("avenant : la version précédente se termine la veille de la date corrigée ; l'avenant reste après le contrat", async () => {
    const [root] = await contractsOf(emp);
    const av = await addContract(A.ctx, emp, {
      ...base,
      weeklyHours: "39",
      startDate: "2027-04-01",
      amendsId: root!.id,
    });
    await expect(
      correctContract(A.ctx, av.id, { ...base, weeklyHours: "39", startDate: "2027-02-01", reason: "erreur" }),
    ).rejects.toThrow(/après le/);
    await correctContract(A.ctx, av.id, {
      ...base,
      weeklyHours: "39",
      startDate: "2027-04-15",
      reason: "date d'effet",
    });
    const [r, a] = await contractsOf(emp);
    expect(r!.endDate).toBe("2027-04-14");
    expect(a!.startDate).toBe("2027-04-15");
    // Le contrat d'origine ne peut pas commencer après son avenant.
    await expect(correctContract(A.ctx, r!.id, { ...base, startDate: "2027-05-01", reason: "erreur" })).rejects.toThrow(
      /avant son avenant/,
    );
  });

  it("un contrat signé ne se corrige plus ; une demande en attente est annulée par la correction", async () => {
    const [, av] = await contractsOf(emp);
    const row = {
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: emp,
      kind: "avenant",
      contractId: av!.id,
      title: "Avenant",
      fileName: "a.pdf",
      documentPdf: Buffer.from("%PDF"),
      documentSha256: "x".repeat(64),
      tokenHash: "t1",
      signerEmail: "lina@exemple.test",
      employerName: "Correction SAS",
      expiresAt: new Date(Date.now() + 86_400_000),
      createdBy: A.ctx.userId,
    };
    const [pending] = await db
      .insert(schema.signatureRequests)
      .values({ ...row, status: "en_attente" } as never)
      .returning();
    await correctContract(A.ctx, av!.id, { ...base, weeklyHours: "39", startDate: "2027-04-16", reason: "date" });
    const [p] = await db.select().from(schema.signatureRequests).where(eq(schema.signatureRequests.id, pending!.id));
    expect(p!.status).toBe("annule");
    await db.insert(schema.signatureRequests).values({ ...row, tokenHash: "t2", status: "signe" } as never);
    await expect(
      correctContract(A.ctx, av!.id, { ...base, weeklyHours: "39", startDate: "2027-04-17", reason: "date" }),
    ).rejects.toThrow(/signé/);
    await expect(deleteContract(A.ctx, av!.id, "erreur")).rejects.toThrow(/signé/);
    await db.delete(schema.signatureRequests).where(eq(schema.signatureRequests.contractId, av!.id));
  });

  it("supprimer : la dernière version seulement ; l'avenant supprimé rend sa fin à la version précédente ; pas avec une DPAE", async () => {
    const [root, av] = await contractsOf(emp);
    await expect(deleteContract(A.ctx, root!.id, "erreur")).rejects.toThrow(/avenant qui suit/);
    await deleteContract(A.ctx, av!.id, "avenant en double");
    const list = await contractsOf(emp);
    expect(list).toHaveLength(1);
    expect(list[0]!.endDate).toBeNull();
    await recordDpae(A.ctx, root!.id, { status: "non_concernee_declaree", note: "test" });
    await expect(deleteContract(A.ctx, root!.id, "erreur")).rejects.toThrow(/DPAE/);
    await recordDpae(A.ctx, root!.id, { status: null });
    await deleteContract(A.ctx, root!.id, "saisi par erreur");
    expect(await contractsOf(emp)).toHaveLength(0);
  });
});

describe("terme convenu d'un CDD et avenant (C02-198, C02-199)", () => {
  const cdd = { ...base, kind: "cdd" as const, cddReason: "accroissement" };
  const start = "2027-09-01";
  let id: string, root: string;
  beforeAll(async () => {
    id = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        gender: "F",
        firstName: "Nora",
        birthName: "Fictive",
        birthDate: "1994-05-02",
        addressLine: "3 rue Fictive",
        postalCode: "75011",
        city: "Paris",
        contract: { ...cdd, startDate: start, endDate: "2027-11-30" },
      })
    ).id;
    root = (await contractsOf(id))[0]!.id;
    await updateEmployer(A.ctx, est, {
      representativeName: "Alex Exemple",
      representativeTitle: "Président",
      siret: "123 456 789 00007",
      apeCode: "56.10A",
      addressLine: "1 rue Exemple",
      postalCode: "75011",
      city: "Paris",
      pensionFund: "Caisse fictive",
    });
  });
  const text = async (kind: "contrat" | "avenant", contractId: string) => {
    const { bytes } = await generateHrDocument(A.ctx, id, kind, contractId);
    const { getDocumentProxy, extractText } = await import("../aides/texte-pdf");
    return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
  };

  it("avenant d'horaires seul : ni le contrat relu ni l'avenant n'annoncent un autre terme", async () => {
    const av = await addContract(A.ctx, id, {
      ...cdd,
      weeklyHours: "39",
      startDate: "2027-10-01",
      endDate: "2027-11-30",
      amendsId: root,
    });
    expect((await contractsOf(id)).find((c) => c.id === root)!.endDate).toBe("2027-09-30");
    const contrat = await text("contrat", root);
    expect(contrat).toContain("prend fin le 30 novembre 2027");
    expect(contrat).not.toContain("30 septembre 2027");
    expect(await text("avenant", av.id)).not.toContain("Terme du contrat");
    await deleteContract(A.ctx, av.id, "essai terminé");
  });

  it("avenant de prolongation supprimé : le CDD reprend son terme d'origine, pas celui de l'avenant", async () => {
    const av = await addContract(A.ctx, id, {
      ...cdd,
      startDate: "2027-10-15",
      endDate: "2028-01-31",
      amendsId: root,
    });
    expect(await text("avenant", av.id)).toContain("Terme du contrat");
    await deleteContract(A.ctx, av.id, "saisi par erreur");
    expect((await contractsOf(id))[0]).toMatchObject({ id: root, endDate: "2027-11-30", endReason: null });
  });
});

describe("l'équipe suit le poste du contrat en cours (v0.291)", () => {
  it("nouveau contrat Serveur après un contrat en Cuisine : l'équipe passe en Salle ; avenant futur appliqué le jour venu ; poste hors liste : équipe gardée", async () => {
    const { endContract, syncTeamsFromContracts } = await import("@/lib/services/team/team-contrats");
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    const id = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName: "Sam",
        birthName: "Exemple",
        contract: { ...base, position: "Chef de partie", startDate: "2025-01-06" },
      })
    ).id;
    const team = async () =>
      (await db.select({ t: schema.employees.team }).from(schema.employees).where(eq(schema.employees.id, id)))[0]!.t;
    expect(await team()).toBe("Cuisine");
    const [first] = await contractsOf(id);
    await endContract(A.ctx, first!.id, { endDate: "2025-12-31", endReason: "demission" });
    await addContract(A.ctx, id, { ...base, position: "Serveur", startDate: today });
    expect(await team()).toBe("Salle");
    const [, cur] = await contractsOf(id);
    await addContract(A.ctx, id, { ...base, position: "Barman", startDate: "2099-01-01", amendsId: cur!.id });
    expect(await team()).toBe("Salle");
    expect(await syncTeamsFromContracts("2099-01-01", { organizationId: A.org.id })).toBeGreaterThanOrEqual(1);
    expect(await team()).toBe("Bar");
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "employee.team_from_contract")));
    expect(logs.length).toBe(2);
    // Passage quotidien : une équipe hors pôles (Plonge) n'est pas écrasée, sauf par un contrat qui commence ce jour.
    await db.update(schema.employees).set({ team: "Plonge" }).where(eq(schema.employees.id, id));
    expect(await syncTeamsFromContracts("2099-01-02", { organizationId: A.org.id, daily: true })).toBe(0);
    expect(await team()).toBe("Plonge");
    await syncTeamsFromContracts("2099-01-01", { organizationId: A.org.id, daily: true });
    expect(await team()).toBe("Bar");
  });

  it("C02-037 : fin refusée si un avenant commence après, portée par l'avenant sinon, refusée si elle recouvre le contrat suivant", async () => {
    const id = (
      await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Fin", birthName: "Avenant" })
    ).id;
    const root = await addContract(A.ctx, id, { ...base, startDate: "2098-01-05" });
    const av = await addContract(A.ctx, id, { ...base, startDate: "2098-03-01", amendsId: root.id });
    await expect(endContract(A.ctx, root.id, { endDate: "2098-02-10", endReason: "demission" })).rejects.toThrow(
      /avenant prend effet le 01\/03\/2098/,
    );
    // L'écran ne propose que la version du jour : la fin va à l'avenant qui court ce jour-là (C02-345).
    await endContract(A.ctx, root.id, { endDate: "2098-04-30", endReason: "demission" });
    await addContract(A.ctx, id, { ...base, startDate: "2098-06-01" });
    await expect(endContract(A.ctx, av.id, { endDate: "2098-06-01", endReason: "demission" })).rejects.toThrow(
      /autre contrat commence le 01\/06\/2098/,
    );
    await endContract(A.ctx, av.id, { endDate: "2098-05-31", endReason: "demission" });
  });
});

describe("DPAE enregistrée pendant la correction (C12-045)", () => {
  it("la remarque de la DPAE est gardée, et la date changée demande de vérifier la déclaration", async () => {
    const autre = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Noa",
      birthName: "Fictif",
      contract: { ...base, startDate: "2027-04-02" },
    });
    const [c] = await contractsOf(autre.id);
    let correction: Promise<unknown> | null = null;
    await db.transaction(async (tx) => {
      await tx
        .update(C)
        .set({ dpaeStatus: "enregistree", dpaeDeclaredOn: "2027-03-20", dpaeNote: "Accusé reçu" })
        .where(eq(C.id, c!.id));
      correction = correctContract(A.ctx, c!.id, { ...base, startDate: "2027-04-01", reason: "mauvaise date" });
      await new Promise((r) => setTimeout(r, 300));
    });
    await correction;
    const [apres] = await contractsOf(autre.id);
    expect(apres!.dpaeNote).toMatch(/vérifiez la déclaration auprès de l'URSSAF.*Accusé reçu/);
  });
});
