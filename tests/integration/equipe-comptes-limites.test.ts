/** Équipe vue par un compte limité (chantier 13, tour 45) : motif d'absence, preuves de signature et salaires notés en charge. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense, listExpenses, setDoubleCountDecision } from "@/lib/services/finance/expenses";
import { hourBankBalances } from "@/lib/services/team/hour-bank";
import { payrollOverlapFlags } from "@/lib/services/team/payroll-cost";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { listSignatures } from "@/lib/services/team/signatures";
import { createEmployee } from "@/lib/services/team/team";
import { createUser } from "@/lib/services/core/auth";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, zoe: string, autre: string;
const nov = { from: "2026-11-01", to: "2026-11-30" };
const as = (role: AccessContext["role"], userId = autre): AccessContext => ({ ...A.ctx, role, userId });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Limites");
  autre = await createUser({ email: "chef@test.local", displayName: "Chef Fictif", password: "motdepasse-fictif-1" });
  const co = await createCompany(A.ctx, { legalName: "Limites SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Limites Paris" })).id;
  zoe = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Fictive",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveuse",
        weeklyHours: "35",
        hourlyRateGross: "14",
      },
    })
  ).id;
});
afterAll(() => pool.end());

describe("compte limité qui voit l'équipe", () => {
  it("bande d'heures : le motif d'un arrêt ou d'une sanction n'est lu que par qui tient les dossiers", async () => {
    await setAbsence(A.ctx, { employeeId: zoe, date: "2026-01-06", kind: "conge_paye" });
    await setAbsence(A.ctx, { employeeId: zoe, date: "2026-01-07", kind: "maladie" });
    await setAbsence(A.ctx, { employeeId: zoe, date: "2026-01-08", kind: "absence_injustifiee" });
    const codes = async (ctx: AccessContext) => {
      const [z] = await hourBankBalances(ctx, est, "2026-01-11");
      return z!.weeks[0]!.days.slice(1, 4).map((d) => d.absence);
    };
    const full = await codes(A.ctx);
    expect(new Set(full).size).toBe(3);
    for (const role of ["chef", "controller"] as const) {
      const [paid, sick, unjustified] = await codes(as(role));
      expect(paid).toBe(full[0]);
      expect(sick).toBe(unjustified);
      expect(full).not.toContain(sick);
    }
    expect(await codes(as("rh"))).toEqual(full);
  });

  it("signatures : adresse, connexion, appareil et motif de refus réservés à qui tient les dossiers", async () => {
    await db.insert(schema.signatureRequests).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: zoe,
      kind: "contrat",
      title: "Contrat de travail",
      fileName: "contrat.pdf",
      documentPdf: Buffer.from("%PDF-fictif"),
      documentSha256: "0".repeat(64),
      status: "refuse",
      signerEmail: "zoe.perso@test.local",
      employerName: "Limites SAS",
      tokenHash: "1".repeat(64),
      expiresAt: new Date("2027-01-31"),
      createdBy: A.ctx.userId,
      refusalNote: "Le salaire ne correspond pas",
      events: [{ at: "2026-12-25T08:00:00.000Z", event: "ouverture", ip: "203.0.113.7", ua: "Appareil fictif" }],
    });
    for (const role of ["chef", "controller"] as const) {
      const rows = await listSignatures(as(role), zoe);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: "refuse", signerEmail: null, refusalNote: null });
      expect(JSON.stringify(rows)).not.toMatch(/zoe\.perso|203\.0\.113|Appareil|salaire/);
    }
    const [row] = await listSignatures(as("rh"), zoe);
    expect(row).toMatchObject({ signerEmail: "zoe.perso@test.local", refusalNote: "Le salaire ne correspond pas" });
  });

  it("charges : un total de salaires n'est lu que par la direction, la paie, la finance ou son auteur", async () => {
    const charge = (ctx: AccessContext, category: "payroll" | "rent", label: string) =>
      createExpense(ctx, {
        establishmentId: est,
        category,
        label,
        periodStart: nov.from,
        periodEnd: nov.to,
        amountHt: "9000",
        vatRate: "0",
        dataStatus: "real_unvalidated",
      });
    await charge(A.ctx, "rent", "Loyer");
    const paie = await charge(A.ctx, "payroll", "Paie novembre");
    const labels = async (ctx: AccessContext) => (await listExpenses(ctx, [est], nov)).map((e) => e.label).sort();
    for (const role of ["chef", "purchasing"] as const) {
      expect(await labels(as(role))).toEqual(["Loyer"]);
      expect((await payrollOverlapFlags(as(role), [est], nov)).has(paie.id)).toBe(false);
    }
    // Droits réglés un par un : noter des charges sans lire le coût du travail.
    const saisie: AccessContext = { ...as("module"), permissions: new Set(["expenses.view", "expenses.create"]) };
    await expect(setDoubleCountDecision(saisie, { id: paie.id, decision: "exclude" })).rejects.toThrow(
      "Charge introuvable.",
    );
    for (const role of ["manager", "accountant", "controller"] as const)
      expect(await labels(as(role))).toEqual(["Loyer", "Paie novembre"]);
    await charge(saisie, "payroll", "Prime notée ici");
    expect(await labels(saisie)).toEqual(["Loyer", "Prime notée ici"]);
  });
});
