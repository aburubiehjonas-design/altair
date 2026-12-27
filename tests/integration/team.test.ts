import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerCsv } from "@/lib/team/register-csv";
import { and, eq } from "drizzle-orm";
import { ZodError } from "zod";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { TeamError } from "@/lib/services/team/team-commun";
import { addContract, endContract } from "@/lib/services/team/team-contrats";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { getEmployee, listEmployees, personnelRegister, teamNames } from "@/lib/services/team/team-lecture";
import { setEmployeeArchived } from "@/lib/services/team/team-depart";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/services/team/employee-commun";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const NIR = "185057800608491",
  IBAN = "FR7630006000011234567890189";
const base = () => ({ establishmentId: est, team: "Cuisine", firstName: "Lucie", birthName: "Martin" });
const cdi = {
  kind: "cdi",
  startDate: "2026-01-05",
  position: "Commis de cuisine",
  weeklyHours: "39",
  hourlyRateGross: "12,50",
  level: "I",
  step: "2",
} as const;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Equipe");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Equipe SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Equipe Paris" })).id;
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Autre Lyon" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Fiches salariés", () => {
  let id: string;
  it("crée la fiche avec matricule automatique, contrat initial, NIR et IBAN chiffrés", async () => {
    const e = await createEmployee(A.ctx, {
      ...base(),
      socialSecurity: "1 85 05 78 006 084 91",
      iban: IBAN.toLowerCase(),
      contract: cdi,
    });
    id = e.id;
    expect(e.registryNumber).toBe(1);
    expect(e.lastName).toBe("Martin");
    expect(e.socialSecurityEnc).not.toContain("1850578");
    expect(e.ibanEnc).not.toContain("FR76");
    const e2 = await createEmployee(A.ctx, { ...base(), firstName: "Hugo", birthName: "Bernard", team: "Salle" });
    expect(e2.registryNumber).toBe(2);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "employee.create")));
    expect(JSON.stringify(audit!.after)).not.toContain("185057");
  });

  it("masque NIR et IBAN, sauf consultation autorisée (tracée)", async () => {
    const masked = (await getEmployee(as("manager"), id, { reveal: true }))!;
    expect(masked.socialSecurity).toMatch(/^•+91$|91$/);
    expect(masked.socialSecurity).not.toContain("1850578");
    expect(masked.canSeeSensitive).toBe(false);
    const clear = (await getEmployee(as("accountant"), id, { reveal: true }))!;
    expect(clear.socialSecurity).toBe(NIR);
    expect(clear.iban).toBe(IBAN);
    const reveals = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "employee.reveal_sensitive")));
    expect(reveals).toHaveLength(1);
  });

  it("ne montre la rémunération qu'à ceux qui lisent la paie (audit cyber CY-02)", async () => {
    for (const role of ["chef", "controller"] as const) {
      const r = (await getEmployee(as(role), id))!;
      expect(r.canSeePay).toBe(false);
      expect(r.contracts.length).toBeGreaterThan(0);
      for (const c of r.contracts) {
        expect(c.hourlyRateGross).toBeNull();
        expect(c.monthlyGross).toBeNull();
      }
      // Le taux en valeur JSON (« "12.50" »), pas une heure de création qui contiendrait « 12.5 » (18:38:12.555Z).
      expect(JSON.stringify(r)).not.toMatch(/"12\.50*"/);
    }
    for (const role of ["owner", "director", "rh", "manager", "accountant"] as const) {
      const r = (await getEmployee(as(role), id))!;
      expect(r.canSeePay).toBe(true);
      expect(r.current!.hourlyRateGross).toMatch(/^12\.5/);
    }
  });

  it("refuse un NIR invalide et la saisie sensible sans permission", async () => {
    await expect(createEmployee(A.ctx, { ...base(), socialSecurity: "185057800608492" })).rejects.toThrow(TeamError);
    await expect(createEmployee(as("manager"), { ...base(), iban: IBAN })).rejects.toThrow(/NIR ou l'IBAN/);
    await expect(updateEmployee(as("manager"), id, { ...base(), iban: "" })).rejects.toThrow(/NIR ou l'IBAN/);
  });

  it("met à jour sans toucher aux données sensibles non transmises", async () => {
    await updateEmployee(A.ctx, id, {
      ...base(),
      lastName: "Martin-Durand",
      phone: "06 00 00 00 00",
      bic: "agri frpp 882",
      disability: "on" as never,
      emergencyContact: "Parent",
    });
    const e = (await getEmployee(A.ctx, id, { reveal: true }))!;
    expect(e.employee.lastName).toBe("Martin-Durand");
    expect(e.employee.bic).toBe("AGRIFRPP882");
    expect(e.employee.disability).toBe(true);
    expect(e.socialSecurity).toBe(NIR);
    await expect(updateEmployee(A.ctx, id, { ...base(), bic: "XX" })).rejects.toThrow(ZodError);
  });

  it("liste par équipe, filtre et recherche ; le chef consulte sans pouvoir modifier", async () => {
    expect((await listEmployees(A.ctx, [est])).map((r) => r.employee.firstName)).toEqual(["Hugo", "Lucie"]);
    expect((await listEmployees(A.ctx, [est], { team: "Cuisine" })).map((r) => r.employee.firstName)).toEqual([
      "Lucie",
    ]);
    expect((await listEmployees(A.ctx, [est], { q: "durand" }))[0]!.contract!.position).toBe("Commis de cuisine");
    expect(await listEmployees(A.ctx, [est], { kind: "cdi" })).toHaveLength(1);
    expect(await teamNames(A.ctx)).toEqual(["Cuisine", "Salle"]);
    expect(await listEmployees(as("chef"), [est])).toHaveLength(2);
    await expect(updateEmployee(as("chef"), id, base())).rejects.toThrow(PermissionDeniedError);
    await expect(listEmployees(as("staff"), [est])).rejects.toThrow(PermissionDeniedError);
  });

  it("isole les organisations", async () => {
    expect(await getEmployee(B.ctx, id)).toBeNull();
    await expect(updateEmployee(B.ctx, id, { ...base(), establishmentId: estB })).rejects.toThrow(TeamError);
    await expect(createEmployee(B.ctx, base())).rejects.toThrow(PermissionDeniedError);
    expect(await listEmployees(B.ctx, [est])).toHaveLength(0);
  });

  describe("Contrats, avenants et registre", () => {
    it("valide les règles du contrat", async () => {
      await expect(addContract(A.ctx, id, { ...cdi, kind: "cdd", startDate: "2027-01-01" })).rejects.toThrow(
        /fin obligatoire/,
      );
      await expect(
        addContract(A.ctx, id, { ...cdi, kind: "cdd", startDate: "2027-01-01", endDate: "2027-02-01" }),
      ).rejects.toThrow(/Motif du CDD/);
      await expect(addContract(A.ctx, id, { ...cdi, weeklyHours: "50", startDate: "2027-01-01" })).rejects.toThrow(
        /48 h/,
      );
      await expect(addContract(A.ctx, id, { ...cdi, startDate: "2026-06-01" })).rejects.toThrow(/couvre déjà/);
    });

    it("un avenant clôt la version précédente la veille, et s'enchaîne", async () => {
      const [c0] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, id));
      const a1 = await addContract(A.ctx, id, {
        ...cdi,
        startDate: "2026-04-01",
        weeklyHours: "35",
        amendsId: c0!.id,
        retroReason: "Avenant saisi après coup (test)",
      });
      const a2 = await addContract(A.ctx, id, {
        ...cdi,
        startDate: "2026-09-01",
        position: "Chef de partie",
        level: "III",
        step: "1",
        amendsId: a1.id,
        retroReason: "Avenant saisi après coup (test)",
      });
      const rows = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, id));
      expect(rows.find((r) => r.id === c0!.id)!.endDate).toBe("2026-03-31");
      expect(rows.find((r) => r.id === a1.id)!.endDate).toBe("2026-08-31");
      expect((await getEmployee(A.ctx, id))!.current!.id).toBe(a2.id);
      await expect(addContract(A.ctx, id, { ...cdi, startDate: "2026-03-01", amendsId: a2.id })).rejects.toThrow(
        /après le début/,
      );
    });

    it("registre : une ligne par embauche, sortie = fin de la dernière version", async () => {
      const reg = await personnelRegister(A.ctx, [est]);
      expect(reg).toHaveLength(1);
      expect(reg[0]!.c.startDate).toBe("2026-01-05");
      expect(reg[0]!.lastEndDate).toBeNull();
      const cur = (await getEmployee(A.ctx, id))!.current!;
      await expect(setEmployeeArchived(A.ctx, id, true)).rejects.toThrow(/encore en cours/);
      await endContract(A.ctx, cur.id, { endDate: "2026-10-31", endReason: "demission" });
      const after = await personnelRegister(A.ctx, [est]);
      expect(after[0]!.lastEndDate).toBe("2026-10-31");
      expect((await getEmployee(A.ctx, id))!.employee.archivedAt).not.toBeNull();
      expect((await listEmployees(A.ctx, [est])).map((r) => r.employee.firstName)).toEqual(["Hugo"]);
      expect((await listEmployees(A.ctx, [est], { status: "sortis" })).map((r) => r.employee.firstName)).toEqual([
        "Lucie",
      ]);
      // Réembauche (v0.283, demande du porteur du 08/12) : un avenant reste refusé, un nouveau contrat réintègre le salarié.
      await expect(addContract(A.ctx, id, { ...cdi, startDate: "2027-01-01", amendsId: cur.id })).rejects.toThrow(
        /sorti des effectifs/,
      );
      const soon = addDays(todayParis(), 7);
      const back = await addContract(A.ctx, id, {
        ...cdi,
        kind: "extra",
        startDate: soon,
        endDate: soon,
        cddReason: "usage",
      });
      expect(back.rehired).toBe(true);
      expect((await getEmployee(A.ctx, id))!.employee.archivedAt).toBeNull();
      expect((await getEmployee(A.ctx, id))!.contracts.some((c) => c.id === cur.id && c.endDate === "2026-10-31")).toBe(
        true,
      ); // historique gardé
      expect(await personnelRegister(A.ctx, [est])).toHaveLength(2);
    });
  });
});

describe("Registre : partie stagiaires (RH-004, audit 13/12/2026)", () => {
  it("tuteur obligatoire ; le stagiaire sort de la partie principale et figure dans sa partie avec tuteur et lieu", async () => {
    const stage = {
      kind: "stage",
      startDate: "2026-05-04",
      endDate: "2026-06-26",
      position: "Commis de cuisine",
    } as const;
    await createEmployee(A.ctx, {
      ...base(),
      firstName: "Inès",
      birthName: "Stage",
      contract: { ...stage, internTutor: "Tuteur Fictif" },
    });
    const csv = registerCsv(await personnelRegister(A.ctx, [est]), false);
    const [main, interns] = csv.split("Stagiaires (partie spécifique du registre)");
    expect(main).not.toContain("Inès");
    expect(interns).toContain("Stage Inès;04/05/2026;26/06/2026;Tuteur Fictif;");
  });

  it("temps partiel, promotion et numérotation par restaurant ; un dirigeant non salarié n'y est pas (C02-134)", async () => {
    const hire = async (lastName: string, contract: Record<string, unknown>) =>
      createEmployee(A.ctx, {
        ...base(),
        firstName: "Test",
        lastName,
        birthName: lastName,
        email: "",
        contract: { ...cdi, startDate: "2026-02-02", ...contract },
      } as never);
    const { id } = await hire("Partiel", { weeklyHours: "24", position: "Serveur" });
    const patron = await hire("Patron", {});
    await db
      .update(schema.employeeContracts)
      .set({ kind: "dirigeant" })
      .where(eq(schema.employeeContracts.employeeId, patron.id));
    const root = (await getEmployee(A.ctx, id))!.contracts[0]!;
    await addContract(A.ctx, id, {
      ...cdi,
      startDate: "2026-06-01",
      weeklyHours: "39",
      position: "Chef de rang",
      amendsId: root.id,
      retroReason: "Promotion fictive",
    });
    // Avenant à venir : il n'est pas encore au registre.
    const now = (await getEmployee(A.ctx, id))!.current!;
    await addContract(A.ctx, id, { ...cdi, startDate: "2099-01-01", position: "Maître d'hôtel", amendsId: now.id });
    const rows = await personnelRegister(A.ctx, [est]);
    const csv = registerCsv(rows, false);
    const line = csv.split("\r\n").find((l) => l.includes("Partiel"))!;
    expect(line).toContain("Serveur, puis Chef de rang (01/06/2026)");
    expect(line).toContain("CDI · salarié à temps partiel · temps complet depuis le 01/06/2026");
    expect(line).not.toContain("Maître");
    expect(csv).not.toContain("Patron");
    // Deux restaurants dans le même fichier : chacun garde sa numérotation.
    const two = registerCsv([...rows, { ...rows[0]!, establishmentId: "autre", establishmentName: "Autre" }], false);
    expect(two.split("\r\n").filter((l) => l.startsWith("1;")).length).toBe(2 + (two.includes("Stagiaires") ? 1 : 0));
  });
});

describe("Autorisations de travail (v0.326)", () => {
  const visa = {
    type: "Visa vacances-travail",
    number: "FICTIF-1",
    validFrom: "2026-01-01",
    expiry: "2026-12-31",
    authorizationDate: null,
    pending: false,
  };
  const card = {
    type: "VLS-TS* ou Carte de séjour « Salarié »",
    number: "FICTIF-2",
    validFrom: "2026-12-01",
    expiry: "2027-11-30",
    authorizationDate: "2026-11-20",
    pending: false,
  };
  it("enregistre plusieurs documents et reprend l'autorisation en cours dans les anciens champs", async () => {
    const e = await createEmployee(A.ctx, {
      ...base(),
      firstName: "Nora",
      workPermits: [visa, card, { type: "", number: "" }] as never,
    });
    expect(e.workPermits).toHaveLength(2);
    expect(e).toMatchObject({
      workPermitType: card.type,
      workPermitNumber: "FICTIF-2",
      workPermitExpiry: "2027-11-30",
    });
    const u = await updateEmployee(A.ctx, e.id, { ...base(), firstName: "Nora", workPermits: [visa] as never });
    expect(u).toMatchObject({ workPermitNumber: "FICTIF-1", workPermitExpiry: "2026-12-31" });
    expect(u.workPermits).toHaveLength(1);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, e.id), eq(schema.auditLog.action, "employee.update")));
    expect(JSON.stringify(audit!.after)).not.toContain("FICTIF");
    // Sans team.sensitive : ni lu, ni écrit (la liste enregistrée est conservée).
    await expect(
      createEmployee(as("manager"), { ...base(), firstName: "Eli", workPermits: [visa] as never }),
    ).rejects.toThrow(TeamError);
    await updateEmployee(as("manager"), e.id, {
      ...base(),
      firstName: "Nora",
      phone: "0600000009",
      workPermits: [] as never,
    });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
    expect(row!.workPermits).toHaveLength(1);
    expect((await getEmployee(as("manager"), e.id))!.employee.workPermits).toEqual([]);
    expect((await getEmployee(as("accountant"), e.id))!.employee.workPermits).toHaveLength(1);
  });
  it("refuse une expiration avant le début de validité", async () => {
    await expect(
      createEmployee(A.ctx, { ...base(), firstName: "Zoé", workPermits: [{ ...visa, expiry: "2025-01-01" }] as never }),
    ).rejects.toThrow(ZodError);
  });
});
