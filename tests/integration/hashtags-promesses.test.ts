import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { estInfo } from "@/lib/services/marketing/post-facts";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Promesses");
  const co = await createCompany(A.ctx, { legalName: "Exemple SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Chez Ida", city: "Paris" })).id;
  await db.insert(schema.seoProfiles).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    cuisines: ["Italienne"],
    keywords: [],
    updatedBy: A.ctx.userId,
  });
  const k = (keyword: string, count: number) => ({ keyword, count, below: null });
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    provider: "google_business",
    status: "connected",
    publicConfig: {
      insights: {
        keywords: [
          k("restaurant halal paris", 900),
          k("restaurant japonais paris", 800),
          k("chez marcel paris", 700),
          k("restaurant italien paris", 90),
          k("restaurant paris 11", 80),
        ],
      },
    },
  });
});
afterAll(async () => {
  await pool.end();
});

it("les hashtags ne reprennent que ce que le restaurant dit de lui-même", async () => {
  const info = await estInfo(A.ctx.organizationId, est, new Date("2026-12-26T10:00:00Z"), db);
  expect(info.keywords).toEqual(["restaurant italien paris", "restaurant paris 11"]);
});
