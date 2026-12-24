import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Finance, huitième tour (audit 360°, chantier 19). Données fictives, aucun réseau. */
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: session.ctx }) }));
import { createExpenseAction } from "@/app/(app)/finance/charges/actions";
import { GET as telecharger } from "@/app/(app)/finance/comptable/exports/telecharger/route";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour8");
  const co = (await createCompany(A.ctx, { legalName: "Tour8 SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Finance, tour 8", () => {
  it("C19-066 : une charge enregistrée n'est jamais annoncée en échec, même sans le droit de voir les charges", async () => {
    session.ctx = {
      ...A.ctx,
      role: "manager",
      permissions: new Set([...ROLE_PERMISSIONS.manager, "expenses.create"].filter((p) => p !== "expenses.view")),
    };
    const f = new FormData();
    for (const [k, v] of Object.entries({
      establishmentId: est,
      category: "food",
      label: "Marché du matin",
      supplier: "",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      amountHt: "120,00",
      vatRate: "5,5",
      dataStatus: "real_unvalidated",
      recurrence: "none",
      recurrenceUntil: "",
    }))
      f.set(k, v);
    const r = await createExpenseAction({ status: "idle", message: null, fieldErrors: {}, values: {} }, f);
    expect([r.status, r.warning]).toEqual(["success", null]);
    expect(
      await db.select().from(schema.expenseEntries).where(eq(schema.expenseEntries.establishmentId, est)),
    ).toHaveLength(1);
  });

  it("C19-070 : un export pas prêt ramène à la page de suivi, jamais à une page blanche", async () => {
    session.ctx = A.ctx;
    const url = new URL(`https://altair.test/finance/comptable/exports/telecharger?e=${est}&k=gl&id=12`);
    const r = await telecharger({ nextUrl: url } as never);
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`/finance/comptable/exports?e=${est}&k=gl&id=12`);
  });
});
