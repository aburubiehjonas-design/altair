/**
 * Un passage automatique choisit ses fiches, puis les traite une à une. Pendant ce temps, une personne en change une : sa décision
 * l'emporte (tour 193, C12-376 à C12-379). Données fictives.
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { scheduleVideoPost } from "@/lib/services/marketing/social";
import { purgeSocialVideos } from "@/lib/services/marketing/social-video";
import { createProduct } from "@/lib/services/purchasing/products";
import { setProductCiqual } from "@/lib/services/purchasing/recipe-nutrition";
import { matchProductsToCiqual } from "@/lib/services/steering/public-data";
import { runEmployeeExits } from "@/lib/services/team/employee-exit";
import { createEmployee } from "@/lib/services/team/team";
import { addContract, syncTeamsFromContracts } from "@/lib/services/team/team-contrats";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const jour = todayParis();
const { employees: E, employeeContracts: C, socialVideos: V, socialPosts: P } = schema;

async function pendant(premier: (tx: DB) => Promise<unknown>, second: () => Promise<unknown>) {
  let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await premier(tx as unknown as DB);
    suite = Promise.allSettled([second()]);
    await new Promise((r) => setTimeout(r, 400));
  });
  const r = (await suite!)[0]!;
  return r.status === "rejected" ? String(r.reason?.message) : r.value;
}
const contrat = (position: string, startDate: string) =>
  ({ kind: "cdi", startDate, position, weeklyHours: "39", hourlyRateGross: "12,50", level: "I", step: "2" }) as const;
let n = 0;
async function salarie(fin: string | null) {
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Cuisine",
    firstName: `Inès${++n}`,
    birthName: "Fictive",
    contract: contrat("Commis de cuisine", addDays(jour, -200)),
  });
  if (fin) await db.update(C).set({ endDate: fin }).where(eq(C.employeeId, e.id));
  return e.id;
}
const fiche = async (id: string) => (await db.select().from(E).where(eq(E.id, id)))[0]!;
async function video() {
  const [v] = await db
    .insert(V)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      fileName: "cuisine.mp4",
      mime: "video/mp4",
      size: 1000,
      parts: 1,
      seconds: 10,
      status: "pret",
      publicToken: crypto.randomUUID(),
      createdAt: new Date(Date.now() - 3 * 86_400_000),
    })
    .returning();
  return v!.id;
}
const programmer = (videoId: string, tx?: DB) =>
  scheduleVideoPost(
    A.ctx,
    {
      establishmentId: est,
      videoId,
      networks: ["facebook"],
      caption: `En cuisine ${++n}`,
      scheduledAt: `${addDays(jour, 1)}T12:00`,
    },
    new Date(),
    tx,
  );
const etat = async (id: string) => (await db.select().from(V).where(eq(V.id, id)))[0]!.status;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Automatique", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Automatique SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  await db.insert(schema.ciqualFoods).values([
    { code: 16400, name: "Beurre à 82% MG, doux", version: "2020" },
    { code: 22000, name: "Oeuf, cru", version: "2020" },
  ] as never);
});
afterAll(async () => {
  await pool.end();
});

it("témoin : contrat fini hier, sans personne en face, le salarié sort des effectifs", async () => {
  const id = await salarie(addDays(jour, -1));
  await runEmployeeExits(jour);
  expect((await fiche(id)).archivedAt).not.toBeNull();
});
it("nouveau contrat enregistré pendant la sortie automatique : le salarié garde sa fiche et son accès", async () => {
  const id = await salarie(addDays(jour, -1));
  await pendant(
    (tx) => addContract(A.ctx, id, contrat("Commis de cuisine", jour) as never, tx),
    () => runEmployeeExits(jour),
  );
  expect((await fiche(id)).archivedAt).toBeNull();
});
it("contrat de salle enregistré pendant le rangement par équipe : l'équipe du nouveau contrat reste", async () => {
  const id = await salarie(null);
  // Fiche rangée à la main dans l'autre pôle : le passage de la nuit veut la remettre en cuisine.
  await db.update(E).set({ team: "Salle" }).where(eq(E.id, id));
  await pendant(
    async (tx) => {
      await tx
        .update(C)
        .set({ endDate: addDays(jour, -1) })
        .where(eq(C.employeeId, id));
      await tx.update(E).set({ updatedAt: new Date() }).where(eq(E.id, id));
    },
    () => syncTeamsFromContracts(jour, { daily: true }),
  );
  expect((await fiche(id)).team).toBe("Salle");
});
it("aliment choisi à la main pendant le rapprochement automatique : le choix reste", async () => {
  const p = await createProduct(A.ctx, { name: "Beurre doux", unit: "kg", category: "food" } as never);
  await pendant(
    (tx) => setProductCiqual(A.ctx, p.id, 22000, tx),
    () => matchProductsToCiqual(db),
  );
  const [r] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, p.id));
  expect([r!.ciqualCode, r!.ciqualSource]).toEqual([22000, "choisi"]);
});
it("vidéo programmée pendant le ménage des vidéos : elle est gardée", async () => {
  const id = await video();
  await pendant(
    (tx) => programmer(id, tx),
    () => purgeSocialVideos(),
  );
  expect(await etat(id)).toBe("pret");
});
it("vidéo programmée juste après son effacement : refus clair, aucune publication sans vidéo", async () => {
  const id = await video();
  const r = await pendant(
    (tx) => purgeSocialVideos(new Date(), tx),
    () => programmer(id),
  );
  expect(await etat(id)).toBe("efface");
  expect(r).toMatch(/envoyez-la de nouveau/);
  expect(await db.$count(P, eq(P.videoId, id))).toBe(0);
});
