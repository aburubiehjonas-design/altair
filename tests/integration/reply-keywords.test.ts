/** Réponses aux avis v0.287 : sans mots-clés dans la règle, ALTAIR prend ceux de la fiche Référencement, sinon ville + cuisine. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getReview } from "@/lib/services/marketing/reputation";
import { saveSeoProfile } from "@/lib/services/marketing/seo";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const add = async (author: string, rating: number) =>
  (
    await db
      .insert(schema.reviews)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "google",
        reviewedOn: "2026-12-01",
        rating,
        author,
        text: "Très bon moment",
        fingerprint: `rk-${author}`,
        createdBy: A.userId,
      })
      .returning({ id: schema.reviews.id })
  )[0]!.id;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mots-clés");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "MC SAS" })).id,
      name: "Le Patio",
      city: "Lyon",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("mots-clés des réponses par défaut", () => {
  it("sans fiche Référencement : « restaurant + ville » ; avis négatif : aucun", async () => {
    const r = await getReview(A.ctx, await add("Marie", 5));
    expect(r.draft).toMatch(/restaurant Lyon/);
    const n = await getReview(A.ctx, await add("Luc", 1));
    expect(n.draft).not.toMatch(/restaurant Lyon/);
  });
  it("avec des mots-clés sur la fiche Référencement : ce sont eux qui sont repris", async () => {
    await saveSeoProfile(A.ctx, {
      establishmentId: est,
      description: "",
      cuisines: "",
      priceRange: "",
      phone: "",
      email: "",
      website: "",
      menuUrl: "",
      links: {},
      keywords: "brunch Lyon, terrasse Presqu'île",
    });
    const r = await getReview(A.ctx, await add("Julie", 5));
    expect(r.draft).toMatch(/brunch Lyon|terrasse Presqu'île/);
    expect(r.draft).not.toMatch(/restaurant Lyon/);
  });
});
