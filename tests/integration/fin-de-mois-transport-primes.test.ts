import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createPayrollBonus } from "@/lib/services/team/payroll-bonuses";
import { addTransport } from "@/lib/services/team/employee-file";
import { closeMonth, monthCloseView } from "@/lib/services/finance/month-close";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lea: string, chef: string;
let create: (firstName: string, kind: "cdi" | "dirigeant") => Promise<string>;
const line = async (id: string) =>
  (await monthCloseView(A.ctx, est, "2026-11")).rows.find((r) => r.employeeId === id)?.values;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TransportPrimes");
  const co = await createCompany(A.ctx, { legalName: "Transport et primes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Trajet" })).id;
  create = async (firstName, kind) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: { kind, startDate: "2026-01-01", position: "Poste", weeklyHours: "35", hourlyRateGross: "13" },
      })
    ).id;
  lea = await create("Léa", "cdi");
  chef = await create("Chef", "dirigeant");
});
afterAll(async () => {
  await pool.end();
});

describe("Fin de mois : transport et primes", () => {
  it("un montant de transport changé en cours de mois part avec ses dates (C12-186)", async () => {
    const abo = { kind: "transports_publics" as const };
    await addTransport(A.ctx, lea, { ...abo, monthlyAmount: "45", startDate: "2026-11-15" });
    await addTransport(A.ctx, lea, { ...abo, monthlyAmount: "40", startDate: "2026-01-01", endDate: "2026-11-14" });
    await addTransport(A.ctx, lea, { kind: "carburant", monthlyAmount: "20", startDate: "2026-11-01" });
    const text = (await line(lea))!.transport.replace(/[\u202f\u00a0]/g, " ");
    expect(text).toBe(
      "Abonnement transports publics 40 € (jusqu'au 14/11) · Frais de carburant ou de recharge 20 € · Abonnement transports publics 45 € (à partir du 15/11)",
    );
  });

  it("le dirigeant qui a une indemnité de transport garde sa ligne (C12-187)", async () => {
    expect(await line(chef)).toBeUndefined();
    await addTransport(A.ctx, chef, { kind: "prime_transport", monthlyAmount: "30", startDate: "2026-01-01" });
    expect((await line(chef))!.transport).toContain("Prime de transport 30");
  });

  it("parti sans que son indemnité soit arrêtée : plus rien les mois suivants", async () => {
    const parti = await create("Parti", "cdi");
    await addTransport(A.ctx, parti, { kind: "prime_transport", monthlyAmount: "25", startDate: "2026-01-01" });
    expect((await line(parti))!.transport).toContain("25");
    const [k] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, parti));
    await db
      .update(schema.employeeContracts)
      .set({ endDate: "2026-10-31", endReason: "demission" })
      .where(eq(schema.employeeContracts.id, k!.id));
    expect(await line(parti)).toBeUndefined();
    const oct = (await monthCloseView(A.ctx, est, "2026-10")).rows.find((r) => r.employeeId === parti);
    expect(oct!.values.transport).toContain("25");
  });

  it("ancien montant jamais arrêté : les deux partent, c'est signalé (C02-334)", async () => {
    const double = async () =>
      (await monthCloseView(A.ctx, est, "2026-11")).checks.find((c) => c.key === "transport_double")?.detail ?? "";
    const velo = await create("Vélo", "cdi");
    const fmd = { kind: "mobilites_durables" as const };
    await addTransport(A.ctx, velo, { ...fmd, monthlyAmount: "30", startDate: "2026-01-01" });
    // Le changement de Léa au 15 est propre : rien à signaler.
    expect(await double()).toBe("");
    await addTransport(A.ctx, velo, { ...fmd, monthlyAmount: "50", startDate: "2026-11-01" });
    expect(await double()).toMatch(/^Vélo/);
  });

  it("primes : même ordre à chaque lecture, le mois envoyé ne paraît pas corrigé (C12-185)", async () => {
    const bonus = (label: string, amountGross: string) =>
      createPayrollBonus(A.ctx, { establishmentId: est, employeeId: lea, date: "2026-11-28", label, amountGross });
    const first = await bonus("Noël", "100");
    await bonus("Assiduité", "50");
    await closeMonth(A.ctx, { establishmentId: est, month: "2026-11" });
    // Date changée puis remise : PostgreSQL relit alors cette prime après l'autre si rien n'impose l'ordre.
    for (const date of ["2026-11-27", "2026-11-28"])
      await db.update(schema.payrollBonuses).set({ date }).where(eq(schema.payrollBonuses.id, first.id));
    const view = await monthCloseView(A.ctx, est, "2026-11");
    expect(view.rows.find((r) => r.employeeId === lea)!.values.primes).toContain("(Noël, Assiduité)");
    expect(view.changes).toEqual([]);
  });
});
