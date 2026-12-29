/**
 * Appli Marketing, tour 60 : un avis transmis à une personne partie de l'équipe restait « Transmis », comme si quelqu'un le
 * suivait. La fiche, la liste et l'alerte le disent, et l'avis se reprend comme avant.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createUser } from "@/lib/services/core/auth";
import { addReview } from "@/lib/services/marketing/reputation";
import { assignReview, assigneesGone } from "@/lib/services/marketing/reputation-attribution";
import { getReview, listReviews } from "@/lib/services/marketing/reputation-lecture";
import { lateNegativeReviews } from "@/lib/services/marketing/reputation-alertes";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-25";
let ctx: AccessContext;
let org = "";
let lieu = "";
let avis = "";
let lea = "";
beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Société A");
  ctx = A.ctx;
  org = A.org.id;
  const co = await createCompany(ctx, { legalName: "Avis SAS" });
  lieu = (await createEstablishment(ctx, { companyId: co.id, name: "Bistrot" })).id;
  lea = await createUser({ email: "lea@test.local", displayName: "Léa", password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId: lea, organizationId: org, role: "director" });
  await addReview(
    ctx,
    {
      establishmentId: lieu,
      source: "google",
      rating: 1,
      author: "Client",
      text: "Froid.",
      reviewedOn: "2026-12-20",
    } as never,
    TODAY,
  );
  avis = (await db.select().from(schema.reviews))[0]!.id;
  await assignReview(ctx, avis, lea);
});
afterAll(() => pool.end());

const etat = async () => {
  const { rows } = await listReviews(ctx, { selection: lieu, filter: "tous" }, TODAY);
  return {
    fiche: (await getReview(ctx, avis)).assignee?.gone,
    liste: (await assigneesGone(ctx, rows)).has(avis),
    alerte: (await lateNegativeReviews(ctx, [lieu], TODAY))[0]?.assigneeGone,
  };
};

describe("avis transmis", () => {
  it("à une personne présente : rien à signaler", async () => {
    expect(await etat()).toEqual({ fiche: false, liste: false, alerte: false });
  });
  it("à une personne partie de l'équipe : signalé partout, sans rien modifier", async () => {
    await db
      .delete(schema.memberships)
      .where(and(eq(schema.memberships.userId, lea), eq(schema.memberships.organizationId, org)));
    expect(await etat()).toEqual({ fiche: true, liste: true, alerte: true });
    expect((await getReview(ctx, avis)).assignee?.name).toBe("Léa");
    // Transmis par qui et quand : gardé depuis toujours, montré sur la page de l'avis (C04-282).
    expect((await getReview(ctx, avis)).assignee).toMatchObject({ by: expect.any(String), at: expect.any(Date) });
  });
  it("repris par quelqu'un d'autre : plus rien à signaler", async () => {
    await assignReview(ctx, avis, ctx.userId, undefined, undefined, lea);
    expect(await etat()).toEqual({ fiche: false, liste: false, alerte: false });
  });
});
