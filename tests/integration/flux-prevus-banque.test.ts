import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultRules, saveAccount } from "@/lib/services/finance/bank";
import { importStatement } from "@/lib/services/finance/bank-releves";
import { archivePlanItem, listPlanItems, savePlanItem, treasury } from "@/lib/services/finance/bank-tresorerie";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, account: string;
const plan = (label: string, startDate: string, amount: string, category = "loyer") =>
  savePlanItem(A.ctx, null, {
    establishmentId: est,
    label,
    category,
    direction: "out",
    amount,
    startDate,
    recurrence: "monthly",
  });
/** Les deux pages qui prévoient la trésorerie : relevés importés, et Trésorerie. */
async function both(today: string) {
  const t = await treasury(A.ctx, est, today, 30);
  if (!t.hasData) throw new Error("données attendues");
  const c = await cashPosition(A.ctx, est, today, 30);
  const planned = c.due.filter((d) => d.kind === "prevu").map((d) => [d.date, d.amount, d.label]);
  expect(t.plans.map((p) => [p.date, p.amount, p.label])).toEqual(planned);
  expect(t.figures.end.value).toBe(c.figures.end.value);
  expect(c.planNotes).toEqual(t.planNotes);
  return { planned, end: t.figures.end.value, notes: t.planNotes };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Flux prévus");
  const co = await createCompany(A.ctx, { legalName: "Flux SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Flux" })).id;
  await createDefaultRules(A.ctx);
  account = (
    await saveAccount(A.ctx, null, {
      establishmentId: est,
      name: "Compte",
      openingBalance: "10000",
      openingDate: "2026-11-01",
    })
  ).id;
  const rows = ["28/11/2026;VIR LOYER;-2500,00;", "26/12/2026;PRLV URSSAF;-900,00;", "28/12/2026;VIR LOYER;-2500,00;"];
  const file = ["Date;Libellé;Montant;Solde", ...rows].join("\n");
  expect((await importStatement(A.ctx, { accountId: account, fileName: "r.csv", content: file })).ok).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

describe("flux prévus et opérations déjà lues", () => {
  it("le loyer payé aujourd'hui est dans le solde : il n'est pas retiré une seconde fois (C12-182)", async () => {
    await plan("Loyer", "2026-11-28", "2500");
    const r = await both("2026-12-28");
    expect(r.planned).toEqual([]);
    expect(r.end).toBe("4100.00"); // 10 000 − 2 500 − 900 − 2 500
    expect(r.notes).toEqual(["« Loyer », prévu le 28/12/2026, est déjà passé en banque : il n'est plus compté."]);
  });

  it("une sortie prévue depuis la dernière opération lue reste comptée (C12-183)", async () => {
    await plan("Emprunt", "2026-12-30", "700", "emprunt");
    const r = await both("2027-01-04");
    expect(r.planned).toEqual([
      ["2027-01-04", "-700.00", "Emprunt (pas encore lu en banque)"],
      ["2027-01-28", "-2500.00", "Loyer"],
      ["2027-01-30", "-700.00", "Emprunt"],
    ]);
    expect(r.end).toBe("200.00"); // 4 100 − 700 − 2 500 − 700
    expect(r.notes[0]).toContain("pas encore lu en banque : compté dès aujourd'hui");
  });

  it("flux retiré deux fois : une seule ligne au journal, première date gardée (C12-184)", async () => {
    const [item] = await listPlanItems(A.ctx, est);
    await archivePlanItem(A.ctx, item!.id);
    const read = () => db.select().from(schema.cashPlanItems).where(eq(schema.cashPlanItems.id, item!.id));
    const [first] = await read();
    await archivePlanItem(A.ctx, item!.id);
    expect((await read())[0]!.archivedAt).toEqual(first!.archivedAt);
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, item!.id), eq(schema.auditLog.action, "cash_plan.archive")));
    expect(log).toHaveLength(1);
  });
});
