/** Programme de fidélité modifié : les cartes rangées dans un téléphone sont mises à jour (audit 360°, C04-123). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { programVisiblyChanged, saveProgram } from "@/lib/services/marketing/loyalty";
import {
  ensureSignupCode,
  markWallet,
  publicSignup,
  refreshProgramCards,
} from "@/lib/services/marketing/loyalty-cards";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-24";
const OLD = new Date("2026-12-01T10:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string;

const program = (establishmentId: string, visitsPerReward: number, rewardLabel = "Café offert") =>
  saveProgram(A.ctx, { establishmentId, active: true, visitsPerReward, rewardLabel, startsOn: "2026-12-01" });
const card = async (establishmentId: string, email: string, wallet: boolean) => {
  const code = await ensureSignupCode(A.ctx, establishmentId);
  const r = await publicSignup(code, { firstName: "Léa", lastName: "Fictive", email }, { ip: null });
  if (wallet) await markWallet(r.card!, "apple");
  await db.update(schema.loyaltyCards).set({ passUpdatedAt: OLD }).where(eq(schema.loyaltyCards.code, r.card!));
  return r.card!;
};
const changedAt = async (code: string) =>
  (
    await db
      .select({ at: schema.loyaltyCards.passUpdatedAt })
      .from(schema.loyaltyCards)
      .where(eq(schema.loyaltyCards.code, code))
  )[0]!.at.getTime();

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Programme", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Programme SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Premier" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Second" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Programme de fidélité modifié", () => {
  it("seules les cartes rangées dans un téléphone, et de cet établissement, sont renvoyées", async () => {
    const before = await program(est, 10);
    await program(other, 10);
    const mine = await card(est, "lea.un@example.test", true);
    const paper = await card(est, "lea.deux@example.test", false);
    const elsewhere = await card(other, "lea.trois@example.test", true);

    expect(programVisiblyChanged(null, before)).toBe(false);
    expect(programVisiblyChanged(before, await program(est, 10))).toBe(false);
    expect(programVisiblyChanged(before, await program(est, 5))).toBe(true);
    await refreshProgramCards(A.ctx.organizationId, est, TODAY);

    expect(await changedAt(mine)).toBeGreaterThan(OLD.getTime());
    expect(await changedAt(paper)).toBe(OLD.getTime());
    expect(await changedAt(elsewhere)).toBe(OLD.getTime());
  });
});
