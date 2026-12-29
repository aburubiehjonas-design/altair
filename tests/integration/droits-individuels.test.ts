import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, ROLE_PERMISSIONS, type AccessContext, type Role } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser, login } from "@/lib/services/core/auth";
import { importSalesFile } from "@/lib/services/finance/sales";
import { connectManagers } from "@/lib/services/marketing/google-connection";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { getPayrollTracking } from "@/lib/services/team/payroll-tracking";
import { createEmployee } from "@/lib/services/team/team";
import { getEmployee, listEmployees, personnelRegister } from "@/lib/services/team/team-lecture";
import { reviewerCandidates } from "@/lib/services/team/team-development";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { weekPerformance } from "@/lib/services/team/planning-validation";
import { planningCostStrip, planningMonthTotals } from "@/lib/services/team/planning-strip";
import { absencesOfMonth } from "@/lib/services/team/rh-overview";
import { exportAuditLogCsv, listAuditLog } from "@/lib/services/compliance/audit-journal";
import { maskPersonalData, writeAudit } from "@/lib/services/core/audit";
import { registerCsv } from "@/lib/team/register-csv";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (chantier 13 : C13-001, C13-002, C13-003, C13-006).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string;
const as = (role: Role, change: { add?: string[]; remove?: string[] } = {}): AccessContext => ({
  ...A.ctx,
  role,
  ...(change.add || change.remove
    ? {
        permissions: new Set(
          [...ROLE_PERMISSIONS[role], ...((change.add ?? []) as never[])].filter((p) => !change.remove?.includes(p)),
        ),
      }
    : {}),
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Droits");
  const co = await createCompany(A.ctx, { legalName: "Droits SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Droits" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await db
    .update(schema.employees)
    .set({
      gender: "X",
      birthDate: "1990-02-03",
      birthPlace: "VilleFictive",
      nationality: "NationFictive",
      addressLine: "1 rue Fictive",
      accountHolder: "Titulaire Fictif",
    })
    .where(eq(schema.employees.id, emp));
  const csv =
    "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement\n2026-11-02;T1;Cuisine;440,00;10;;10;CB";
  await importSalesFile(A.ctx, { establishmentId: est, fileName: "s.csv", content: csv, today: "2026-11-04" });
});
afterAll(async () => {
  await pool.end();
});

describe("un accès retiré ou ajouté à une personne compte partout", () => {
  it("ventes retirées : absentes du suivi de la masse salariale", async () => {
    const week = { from: "2026-11-02", to: "2026-11-08" };
    const full = await getPayrollTracking(as("manager"), est, week, "2026-11-04");
    const less = await getPayrollTracking(as("manager", { remove: ["sales.view"] }), est, week, "2026-11-04");
    expect(JSON.stringify(full)).toContain("400.00");
    expect(JSON.stringify(less)).not.toContain("400.00");
  });

  it("personnes prévenues et évaluateurs : le droit de la personne, pas celui de son rôle", async () => {
    const add = async (email: string, role: Role, plus: string[], minus: string[]) => {
      const userId = await createUser({ email, displayName: email, password: "MotDePasseTest-123" });
      await db.insert(schema.memberships).values({
        userId,
        organizationId: A.org.id,
        role,
        permissionsAdded: plus,
        permissionsRemoved: minus,
      });
      return userId;
    };
    const plus = await add("plus@test.local", "viewer", ["connect.manage", "team.manage"], []);
    const moins = await add("moins@test.local", "admin", [], ["connect.manage", "team.manage"]);
    const managers = await connectManagers(db, A.org.id);
    expect(managers).toContain(plus);
    expect(managers).not.toContain(moins);
    const reviewers = (await reviewerCandidates(A.ctx)).map((r) => r.id);
    expect(reviewers).toContain(plus);
    expect(reviewers).not.toContain(moins);
  });
});

describe("état civil, adresse et banque d'un salarié", () => {
  const marks = /1990-02-03|03\/02\/1990|VilleFictive|NationFictive|1 rue Fictive|Titulaire Fictif/;
  it.each(["chef", "controller"] as Role[])("%s : voit l'équipe, pas les données personnelles", async (role) => {
    const ctx = as(role);
    expect(JSON.stringify(await listEmployees(ctx, [est]))).not.toMatch(marks);
    const e = await getEmployee(ctx, emp);
    expect(JSON.stringify(e)).not.toMatch(marks);
    expect(JSON.stringify(e)).toContain("Fictive");
    const rows = await personnelRegister(ctx, [est]);
    expect(JSON.stringify(rows)).not.toMatch(marks);
    const csv = registerCsv(rows, true, !seesCivilStatus(ctx));
    expect(csv).not.toMatch(marks);
    expect(csv).toContain("Non communiqué (droit restreint)");
  });
  it.each(["owner", "manager", "rh"] as Role[])("%s : gère les dossiers, voit tout l'état civil", async (role) => {
    const ctx = as(role);
    expect(JSON.stringify(await getEmployee(ctx, emp))).toMatch(/VilleFictive/);
    expect(registerCsv(await personnelRegister(ctx, [est]), false, !seesCivilStatus(ctx))).toMatch(/NationFictive/);
  });
});

describe("RH › Masse salariale", () => {
  it("le rôle RH lit les paramètres ; un serveur reste refusé", async () => {
    await expect(getPayrollParameters(as("rh"), est)).resolves.toEqual([]);
    await expect(getPayrollParameters(as("staff"), est)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("connexion : essais envoyés au même instant", () => {
  const counts = async (ip: string) =>
    (await db.select().from(schema.authThrottle).where(eq(schema.authThrottle.kind, "login_account"))).filter((r) =>
      r.ip.endsWith(`|${ip}`),
    ).length;
  it("30 mauvais essais ensemble : 5 au plus sont examinés, puis le bon mot de passe est refusé", async () => {
    await createUser({ email: "rafale@test.local", displayName: "Rafale", password: "MotDePasseTest-123" });
    const meta = { ip: "10.13.0.1", userAgent: "vitest" };
    const r = await Promise.all(Array.from({ length: 30 }, (_, i) => login("rafale@test.local", `faux-${i}`, meta)));
    expect(r.every((x) => x.ok === false)).toBe(true);
    expect(await counts("10.13.0.1")).toBeLessThanOrEqual(5);
  });
  it("une connexion réussie ne laisse aucun essai compté", async () => {
    const id = await createUser({ email: "bonne@test.local", displayName: "Bonne", password: "MotDePasseTest-123" });
    const r = await login("bonne@test.local", "MotDePasseTest-123", { ip: "10.13.0.2", userAgent: "vitest" });
    expect(r.ok).toBe(true);
    expect(await counts("10.13.0.2")).toBe(0);
    const left = await db
      .select()
      .from(schema.authThrottle)
      .where(and(eq(schema.authThrottle.kind, "login_global"), eq(schema.authThrottle.ip, `acct-all:user:${id}`)));
    expect(left).toEqual([]);
  });
});

describe("planning : ni salaire déductible, ni motif d'absence privé (C13-008, C13-010)", () => {
  beforeAll(async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: emp,
      date: "2026-11-10",
      startTime: "10:00",
      endTime: "17:00",
    });
    await setAbsence(A.ctx, {
      employeeId: emp,
      date: "2026-11-12",
      kind: "maladie",
      part: "journee",
      note: "NoteFictive",
    });
    await setAbsence(A.ctx, { employeeId: emp, date: "2026-11-13", kind: "conge_paye", part: "journee" });
  });
  it("chef de cuisine : heures et équipe, sans taux, coût par personne ni coût d'un jour", async () => {
    const w = await getWeek(as("chef"), est, "2026-11-10");
    expect(w.rows[0]).toMatchObject({ rate: null, cost: null, minutes: 420 });
    expect(w.rows[0]!.contract!.hourlyRateGross).toBeNull();
    expect(Object.values(w.rows[0]!.contractByDay).every((c) => !c?.hourlyRateGross)).toBe(true);
    const p = await weekPerformance(as("chef"), est, "2026-11-10");
    expect(p.days.every((d) => d.plannedCost === null)).toBe(true);
    expect((await planningCostStrip(as("chef"), est, "2026-11-10")).days.every((d) => d.cost === null)).toBe(true);
    const month = (role: Role) =>
      planningMonthTotals(as(role), est, "2026-11-10", { mode: "budget", today: "2026-11-10" });
    // Le total suit la même réserve que le coût d'un jour (C13-112).
    expect((await month("manager")).cell.cost).not.toBeNull();
    expect((await month("chef")).cell.cost).toBeNull();
  });
  it("état civil et titres suivent les droits de la fiche ; sécurité sociale et IBAN jamais joints (C13-026)", async () => {
    await db
      .update(schema.employees)
      .set({ socialSecurityEnc: "scelle-nir", ibanEnc: "scelle-iban", workPermitNumber: "TitreFictif" })
      .where(eq(schema.employees.id, emp));
    const prive = /1990-02-03|VilleFictive|NationFictive|1 rue Fictive|Titulaire Fictif|TitreFictif|scelle-/;
    for (const role of ["chef", "controller"] as Role[]) {
      expect(JSON.stringify(await getWeek(as(role), est, "2026-11-10"))).not.toMatch(prive);
      const reg = await personnelRegister(as(role), [est]);
      expect(JSON.stringify(reg)).not.toMatch(prive);
      expect(reg[0]!.c).toMatchObject({ hourlyRateGross: null, monthlyGross: null });
    }
    const perf = await weekPerformance(as("chef"), est, "2026-11-10");
    expect(JSON.stringify(perf.week.rows.map((r) => r.employee))).not.toMatch(prive);
    const w = JSON.stringify(await getWeek(as("manager"), est, "2026-11-10"));
    expect(w).toMatch(/VilleFictive/);
    expect(w).not.toMatch(/scelle-/);
    expect((await personnelRegister(A.ctx, [est]))[0]!.c.hourlyRateGross).not.toBeNull();
  });
  it("motif de départ : pour ceux qui gèrent les dossiers ; la date de fin reste visible (C13-047)", async () => {
    const C = schema.employeeContracts;
    const set = (endDate: string | null, endReason: string | null) =>
      db.update(C).set({ endDate, endReason }).where(eq(C.employeeId, emp));
    await set("2026-11-14", "licenciement");
    try {
      const lus = async (role: Role) => [
        (await getWeek(as(role), est, "2026-11-10")).rows[0]!.contractByDay["2026-11-10"]!,
        (await getEmployee(as(role), emp))!.contracts[0]!,
        (await listEmployees(as(role), [est])).find((r) => r.employee.id === emp)!.contract!,
        (await personnelRegister(as(role), [est]))[0]!.c,
      ];
      for (const role of ["chef", "controller"] as Role[])
        for (const c of await lus(role)) expect(c).toMatchObject({ endDate: "2026-11-14", endReason: null });
      for (const role of ["manager", "rh"] as Role[])
        for (const c of await lus(role)) expect(c.endReason).toBe("licenciement");
      await set("2026-11-14", "avenant");
      for (const c of await lus("chef")) expect(c.endReason).toBe("avenant");
    } finally {
      await set(null, null);
    }
  });
  it("gérant : rien ne change", async () => {
    const w = await getWeek(as("manager"), est, "2026-11-10");
    expect(w.rows[0]!.rate!.toFixed(2)).toBe("13.00");
    const p = await weekPerformance(as("manager"), est, "2026-11-10");
    expect(p.days.some((d) => d.plannedCost?.gt(0))).toBe(true);
  });
  it("arrêt maladie : « Absent » pour qui ne gère pas les dossiers, congé payé toujours écrit", async () => {
    for (const role of ["chef", "controller"] as Role[]) {
      const kinds = (await getWeek(as(role), est, "2026-11-10")).rows[0]!.absences.map((a) => a.kind).sort();
      expect(kinds).toEqual(["absent", "conge_paye"]);
      const month = await absencesOfMonth(as(role), est, "2026-11");
      expect(JSON.stringify(month)).not.toMatch(/maladie/);
      expect(JSON.stringify(await getWeek(as(role), est, "2026-11-10"))).not.toMatch(/maladie|NoteFictive/i);
    }
    const seen = (await getWeek(as("manager"), est, "2026-11-10")).rows[0]!.absences.map((a) => a.kind);
    expect(seen).toContain("maladie");
  });
});

describe("journal : n'ouvre pas ce que les écrans cachent (C13-009)", () => {
  it("jetons et secrets jamais écrits en clair", () => {
    const out = JSON.stringify(
      maskPersonalData("reservation", {
        manageToken: "jeton-clair",
        nested: { appleAuthToken: "jeton-clair", clientSecret: "jeton-clair" },
        readOnlyToken: true,
        internalNote: "jeton-clair",
      }),
    );
    expect(out).not.toContain("jeton-clair");
    expect(out).toContain('"readOnlyToken":true');
  });
  it("l'empreinte d'un fichier ou d'un contenu signé reste lisible : ce n'est pas un secret (FI-18)", () => {
    const after = { fileHash: "abc", contentHash: "def", hash: "012" };
    expect(maskPersonalData("pennylane_record", after)).toEqual(after);
    expect(JSON.stringify(maskPersonalData("invite", { tokenHash: "abc", codeHash: "def" }))).not.toMatch(/abc|def/);
  });
  it("contrôleur de gestion : salaires et absences réservés ; un ancien jeton en clair n'est montré à personne", async () => {
    await db.insert(schema.auditLog).values({
      organizationId: A.org.id,
      userId: A.userId,
      action: "reservation.create",
      entityType: "reservation",
      after: { name: "Client fictif", manageToken: "vieux-jeton-clair" },
    });
    await writeAudit(db, {
      organizationId: A.org.id,
      userId: A.userId,
      action: "payroll.acompte.request",
      entityType: "employee",
      entityId: emp,
      after: { amount: "123.45" },
    });
    const own = (await exportAuditLogCsv(A.ctx, {})).body;
    expect(own).toContain("123.45");
    // Le nom d'un client ne se lit plus dans le journal, même par la direction : il vient de sa fiche (C13-124).
    expect(own).toMatch(/Réservation : création.*\[masqué/);
    expect(own).not.toContain("Client fictif");
    expect(own).not.toContain("vieux-jeton-clair");
    const ctl = (await exportAuditLogCsv(as("controller"), {})).body;
    expect(ctl).not.toMatch(/123\.45|maladie|hourlyRateGross|vieux-jeton-clair/);
    expect(ctl).toContain("payroll.acompte.request");
    expect(JSON.stringify((await listAuditLog(as("controller"), {})).rows)).not.toMatch(/123\.45|maladie/);
  });
});

describe("connexion : limite par adresse IP sous une rafale (C13-012)", () => {
  it("30 identifiants différents ensemble : 10 examinés au plus", async () => {
    const meta = { ip: "10.13.0.3", userAgent: "vitest" };
    const r = await Promise.all(
      Array.from({ length: 30 }, (_, i) => login(`rafale-${i}@test.local`, "faux-mot", meta)),
    );
    expect(r.filter((x) => x.ok === false && x.reason === "invalid").length).toBeLessThanOrEqual(10);
    expect((await login("rafale-99@test.local", "faux-mot", meta)).ok).toBe(false);
  });
});
