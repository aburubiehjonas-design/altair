import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { validateShift } from "@/lib/services/team/planning-validation";
import { createDeduction, listAdvances, markAdvancePaid } from "@/lib/services/team/payroll-deductions";
import { createPayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { addTransport } from "@/lib/services/team/employee-file";
import {
  closeMonth,
  closingSnapshot,
  monthCloseView,
  monthFollowUp,
  monthVariables,
} from "@/lib/services/finance/month-close";
import { absencesOfMonth } from "@/lib/services/team/rh-overview";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { lockRhMonth } from "@/lib/services/team/rh-lock";
import { createUser } from "@/lib/services/core/auth";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, zoe: string, max: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("FinMois");
  B = await makeTenant("FinMoisAutre");
  const co = await createCompany(A.ctx, { legalName: "Fin de mois SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Fin de mois" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  zoe = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Zoé",
      birthName: "Fictive",
      contract: { kind: "cdi", startDate: "2026-11-16", position: "Commis", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
  max = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Max",
      birthName: "Fictif",
      contract: {
        kind: "cdd",
        cddReason: "accroissement",
        startDate: "2026-09-01",
        endDate: "2026-11-20",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  // Semaine du 2 novembre : Eva 5 × 8 h validées (40 h), 2 repas ; Max 2 jours prévus seulement ; arrêt maladie de Max le 12.
  for (let i = 0; i < 5; i++) {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: `2026-11-0${2 + i}`,
      startTime: "10:00",
      endTime: "18:30",
      breakMinutes: 30,
    });
    await validateShift(A.ctx, s.id, { meals: i < 2 ? 1 : 0 });
  }
  for (const d of ["2026-11-02", "2026-11-03"])
    await createShift(A.ctx, { establishmentId: est, employeeId: max, date: d, startTime: "10:00", endTime: "17:00" });
  await setAbsence(A.ctx, { employeeId: max, date: "2026-11-12", kind: "maladie" });
  await createDeduction(A.ctx, {
    establishmentId: est,
    employeeId: eva,
    kind: "acompte",
    monthFrom: "2026-11",
    amount: "200",
  });
  await createPayrollBonus(A.ctx, {
    establishmentId: est,
    employeeId: eva,
    date: "2026-11-28",
    label: "Prime de fin d'année",
    amountGross: "150,50",
  });
  await addTransport(A.ctx, eva, { kind: "transports_publics", monthlyAmount: "43,15", startDate: "2026-01-01" });
});
afterAll(async () => {
  await pool.end();
});

describe("RH › Fin de mois", () => {
  it("acompte accordé sans versement noté : signalé avant l'envoi, car il est déduit de la paie (C02-122)", async () => {
    const alerte = async () =>
      (await monthCloseView(A.ctx, est, "2026-11")).checks.find((c) => c.key === "acomptes-non-verses");
    expect(await alerte()).toMatchObject({ severity: "orange", detail: expect.stringContaining("1 acompte (Eva") });
    const [a] = (await listAdvances(A.ctx, est, { filter: "acceptes", month: "2026-11" })).rows;
    await markAdvancePaid(A.ctx, a!.d.id, "2026-11-20");
    expect(await alerte()).toBeUndefined();
    await markAdvancePaid(A.ctx, a!.d.id, null);
  });

  it("droits et cloisonnement", async () => {
    await expect(monthCloseView({ ...A.ctx, role: "staff" }, est, "2026-11")).rejects.toThrow(PermissionDeniedError);
    await expect(monthCloseView(B.ctx, est, "2026-11")).rejects.toThrow();
    await expect(monthCloseView(A.ctx, est, "2026-13")).rejects.toThrow(/Mois invalide/);
    // Responsable sans données sensibles : voit les heures, pas les montants, et ne peut pas enregistrer l'envoi.
    const m = await monthCloseView({ ...A.ctx, role: "manager" }, est, "2026-11");
    expect(m.sensitive).toBe(false);
    expect(m.rows.find((r) => r.employeeId === eva)!.values.acompte).toBe("");
    await expect(closeMonth({ ...A.ctx, role: "manager" }, { establishmentId: est, month: "2026-11" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(closeMonth(B.ctx, { establishmentId: est, month: "2026-11" })).rejects.toThrow();
    // RH-007 (audit 13/12) : la comptable lit le mois et ses montants, sans enregistrer l'envoi.
    const acc = await monthCloseView({ ...A.ctx, role: "accountant" }, est, "2026-11");
    expect(acc.sensitive).toBe(true);
    expect(acc.rows.find((r) => r.employeeId === eva)).toBeTruthy();
    await expect(
      closeMonth({ ...A.ctx, role: "accountant" }, { establishmentId: est, month: "2026-11" }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("une semaine de congés posée en entier : 7 jours posés, 6 décomptés, comme le solde (C02-255)", async () => {
    await db.insert(schema.planningAbsences).values(
      Array.from({ length: 7 }, (_, i) => ({
        organizationId: A.org.id,
        employeeId: eva,
        date: `2026-02-0${2 + i}`,
        kind: "conge_paye" as const,
        part: "journee" as const,
        createdBy: A.userId,
      })),
    );
    const v = await monthVariables(A.ctx, est, "2026-02");
    const line = JSON.stringify(v);
    expect(line).toContain("CP 7 j dont 6 décomptés (du 02/02 au 08/02)");
    const { lines } = await absencesOfMonth(A.ctx, est, "2026-02");
    expect(lines).toMatchObject([{ byKind: { conge_paye: 14 }, cpCounted: "6" }]);
    await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, eva));
  });
  it("mutuelle : rien à réclamer pour un stagiaire (C02-257)", async () => {
    const c = schema.employeeContracts;
    const [k] = await db.select().from(c).where(eq(c.employeeId, eva));
    const mutuelle = async () =>
      (await monthCloseView(A.ctx, est, "2026-11")).rows.find((r) => r.employeeId === eva)!.values.mutuelle;
    await db.update(c).set({ kind: "stage" }).where(eq(c.id, k!.id));
    expect(await mutuelle()).toBe("");
    await db.update(c).set({ kind: k!.kind }).where(eq(c.id, k!.id));
    expect(await mutuelle()).toBe("Non renseignée");
  });
  it("variables de paie : heures, repas, absences, mouvements et montants", async () => {
    const v = await monthCloseView(A.ctx, est, "2026-11");
    const e = v.rows.find((r) => r.employeeId === eva)!.values;
    expect(e).toMatchObject({
      contrat: "CDI 35 h",
      heures: "40,00",
      contratMaj: "",
      sup10: "4,00",
      sup20: "1,00",
      repas: "2",
      acompte: "200,00 €",
      primes: "150,50 € (Prime de fin d'année)",
      mouvement: "",
    });
    expect(e.transport).toContain("43,15 €");
    expect(e.mutuelle).toBe("Non renseignée");
    expect(v.rows.find((r) => r.employeeId === zoe)!.values.mouvement).toBe("Entrée le 16/11");
    const m = v.rows.find((r) => r.employeeId === max)!.values;
    expect(m.mouvement).toBe("Sortie le 20/11");
    expect(m.absences).toBe("Maladie 1 j (le 12/11)");
    expect(v.checks.map((c) => c.key)).toEqual([
      "planning",
      "sans-activite",
      "semaines-vides",
      "acomptes-non-verses",
      "dpae",
      "arrets",
      "sorties",
      "mois-precedent-absent",
    ]);
    // C02-232 : ce qui reste à Max le jour de son départ. 2 mois à 2,5 j, puis 20 jours de novembre dont un d'arrêt : 1,65 j.
    expect(v.checks.find((c) => c.key === "sorties")!.detail).toContain(
      "Max Fictif le 20/11 (6,65 j de congés restants) : solde de tout compte",
    );
    // Audit RH 21/12 (RH-04) : Zoé, sous contrat sans aucune heure ni absence, garde sa ligne (0 h) et elle est signalée.
    expect(v.rows.find((r) => r.employeeId === zoe)!.values.heures).toBe("0");
    expect(v.checks.find((c) => c.key === "sans-activite")!.detail).toContain("Zoé");
    expect(v.checks.find((c) => c.key === "dpae")!.detail).toContain("Zoé");
    expect(v.versions).toEqual([]);
    expect(v.changes).toEqual([]);
  });

  it("envoi enregistré en version, corrections montrées ensuite, nouvel envoi = version 2", async () => {
    // C02-103 : double appui sur « Marquer comme envoyé », une seule version.
    const envoi = { establishmentId: est, month: "2026-11", note: "Envoyé par e-mail" };
    const [v1, again] = await Promise.all([closeMonth(A.ctx, envoi), closeMonth(A.ctx, envoi)]);
    expect(v1!.version).toBe(1);
    expect(again!.id).toBe(v1!.id);
    expect(v1.openChecks).toEqual([
      "Heures non confirmées",
      "Sous contrat, sans heure ni absence",
      "Semaine sans heure ni absence",
      "Acomptes accordés, versement non noté",
      "Entrée sans DPAE enregistrée",
    ]);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "payroll.month.close")));
    expect(audit).toBeTruthy();
    expect((await monthCloseView(A.ctx, est, "2026-11")).changes).toEqual([]);

    // Correction après l'envoi : un shift de plus validé pour Eva, rien n'est bloqué.
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: "2026-11-07",
      startTime: "10:00",
      endTime: "14:00",
    });
    await validateShift(A.ctx, s.id, {});
    const after = await monthCloseView(A.ctx, est, "2026-11");
    expect(after.changes.map((c) => `${c.field}:${c.before}>${c.after}`)).toEqual(
      expect.arrayContaining(["heures:40,00>44,00", "sup20:1,00>4,00", "sup50:>1,00"]),
    );

    const v2 = await closeMonth(A.ctx, { establishmentId: est, month: "2026-11" });
    expect(v2.version).toBe(2);
    const fresh = await monthCloseView(A.ctx, est, "2026-11");
    expect(fresh.changes).toEqual([]);
    expect(fresh.versions.map((x) => x.version)).toEqual([2, 1]);
    // La version 1 reste telle qu'envoyée.
    const snap = await closingSnapshot(A.ctx, est, "2026-11", 1);
    expect(snap.snapshot.find((r) => r.employeeId === eva)!.values.heures).toBe("40,00");
    await expect(closingSnapshot({ ...A.ctx, role: "manager" }, est, "2026-11", 1)).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("suivi après l'envoi : envoyé, ouvert par la comptable, bulletins déposés, verrouillé (lot 3)", async () => {
    const f0 = await monthFollowUp(A.ctx, est, "2026-11");
    expect(f0.sent?.version).toBeGreaterThanOrEqual(1);
    expect(f0.opened).toBeNull();
    expect(f0.payslips!.filed).toBe(0);
    expect(f0.payslips!.expected).toBeGreaterThan(0);
    // La comptable (rôle Comptable, son propre compte) télécharge le fichier du mois.
    const accId = await createUser({
      email: "compta-suivi@test.local",
      displayName: "Cabinet fictif",
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId: accId, organizationId: A.org.id, role: "accountant" });
    const acc = { userId: accId, organizationId: A.org.id, role: "accountant" as const, establishmentIds: null };
    // C19-115 : le fichier du même mois d'un autre restaurant porte le même nom et ne compte pas ici.
    const co = await createCompany(A.ctx, { legalName: "Voisin de paie SAS" });
    const other = await createEstablishment(A.ctx, { companyId: co.id, name: "Autre restaurant" });
    const open = (entityId?: string) =>
      logGeneratedDownload(acc, {
        permission: "clock.view",
        source: "data_export",
        entityId,
        fileName: "altair-variables-paie-2026-11.xlsx",
        disposition: "attachment",
        bytes: new Uint8Array([1, 2, 3]),
      });
    await open(other.id);
    expect((await monthFollowUp(A.ctx, est, "2026-11")).opened).toBeNull();
    await open(est);
    // Un bulletin déposé pour le premier salarié de la version envoyée.
    const first = (await monthFollowUp(A.ctx, est, "2026-11")).payslips!.missing[0]!;
    const sent = (await closingSnapshot(A.ctx, est, "2026-11", f0.sent!.version)).snapshot as {
      employeeId: string;
      name: string;
    }[];
    const who = sent.find((r) => r.name === first)!.employeeId;
    await uploadEmployeeFile(A.ctx, who, {
      category: "bulletin",
      period: "2026-11",
      fileName: "bulletin.pdf",
      bytes: new TextEncoder().encode("%PDF-1.4\n% bulletin fictif\n%%EOF"),
    });
    const f1 = await monthFollowUp(A.ctx, est, "2026-11");
    expect(f1.opened?.by).toBe("Cabinet fictif");
    expect(f1.payslips!.filed).toBe(1);
    expect(f1.payslips!.missing).not.toContain(first);
    expect(f1.locked).toBeNull();
    await lockRhMonth(A.ctx, { establishmentId: est, month: "2026-11", today: "2026-12-20" });
    expect((await monthFollowUp(A.ctx, est, "2026-11")).locked).not.toBeNull();
    // Mois jamais envoyé : rien de suivi.
    expect(await monthFollowUp(A.ctx, est, "2025-03")).toMatchObject({ sent: null, opened: null, payslips: null });
  });

  it("mois suivant : comparé à novembre tel qu'envoyé (lot 3, paie sans oubli)", async () => {
    const d = await monthCloseView(A.ctx, est, "2026-12");
    const keys = d.checks.map((c) => c.key);
    expect(keys).not.toContain("mois-precedent-absent");
    const gone = d.checks.find((c) => c.key === "salarie-disparu");
    // Max est sorti le 20/11 : il n'est pas signalé ; les autres, sans ligne en décembre, le sont.
    if (gone) expect(gone.detail).not.toContain("Max");
  });

  it("mois sans rien : envoi refusé avec un message clair", async () => {
    expect(await monthVariables(A.ctx, est, "2025-03")).toEqual([]);
    await expect(closeMonth(A.ctx, { establishmentId: est, month: "2025-03" })).rejects.toThrow(/rien à envoyer/);
  });
});

it("extra revenu trois fois : chaque venue part à la comptable, une seule mission sans DPAE suffit à alerter (C12-227)", async () => {
  const days = ["2026-10-03", "2026-10-10", "2026-10-17"];
  const extra = { kind: "extra" as const, position: "Serveur", hourlyRateGross: "12" };
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Léo",
    birthName: "Fictif",
    contract: { ...extra, startDate: days[0]!, endDate: days[0]! },
  });
  const K = schema.employeeContracts;
  const [first] = await db.select().from(K).where(eq(K.employeeId, id));
  // Seule la première mission n'est pas déclarée : le contrôle ne regardait que la dernière.
  await db.insert(K).values(
    days.slice(1).map((day) => ({
      ...first!,
      id: undefined,
      startDate: day,
      endDate: day,
      dpaeStatus: "enregistree",
      dpaeDeclaredOn: day,
    })),
  );
  const v = await monthCloseView(A.ctx, est, "2026-10");
  expect(v.rows.find((r) => r.employeeId === id)!.values.mouvement).toBe(
    "Entrées les 03/10, 10/10 et 17/10 · Sorties les 03/10, 10/10 et 17/10",
  );
  expect(v.checks.find((c) => c.key === "dpae")!.detail).toContain("Léo");
  expect(v.checks.find((c) => /solde de tout compte/.test(c.detail))!.detail).toContain(
    "Léo Fictif les 03/10, 10/10 et 17/10",
  );
  await db.update(K).set({ dpaeStatus: "enregistree", dpaeDeclaredOn: days[0] }).where(eq(K.id, first!.id));
  const after = (await monthCloseView(A.ctx, est, "2026-10")).checks.find((c) => c.key === "dpae");
  expect(after?.detail ?? "").not.toContain("Léo");
});
