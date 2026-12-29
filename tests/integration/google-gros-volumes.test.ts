/**
 * Pages Google avec beaucoup d'historique (audit 360°, chantier 21, tour 97) : cent échecs ne cachent pas une actualité à
 * valider, et la recherche dans les avis rend les mêmes avis avec leurs thèmes. Google n'est jamais appelé.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { googlePostQueue, isStoppedGooglePost, QUEUE_MAX } from "@/lib/services/marketing/google-posts";
import { listReviews } from "@/lib/services/marketing/reputation-lecture";
import { marketingToday } from "@/lib/services/marketing/today";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const DAY = 86_400_000;
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Gros volumes", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Volumes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(() => pool.end());

it("une actualité à valider reste visible derrière cent échecs (C21-255)", async () => {
  const post = (n: number, at: number, status: string, nextAttemptAt: Date | null = null) => ({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    source: "photo",
    generator: "modele",
    summary: `Actualité ${n}`,
    publicToken: `volume-${n}`,
    scheduledFor: new Date(at),
    status,
    nextAttemptAt,
  });
  const now = Date.now();
  await db.insert(schema.googlePosts).values([
    ...Array.from({ length: QUEUE_MAX + 5 }, (_, i) => post(i, now - (i + 2) * DAY, "echec")),
    post(900, now + 2 * DAY, "brouillon"),
    post(901, now - DAY, "echec", new Date(now + 3_600_000)),
    // Prévue hier soir, retenue faute d'accès : plus dans le calendrier, elle n'était montrée nulle part (tour 178).
    post(902, now - 0.9 * DAY, "planifie", new Date(now - 0.9 * DAY)),
    post(903, now + DAY, "planifie", new Date(now + DAY)),
  ]);
  const queue = await googlePostQueue(A.ctx, [est]);
  expect(queue.filter((p) => p.status === "brouillon").map((p) => p.summary)).toEqual(["Actualité 900"]);
  expect(queue.filter((p) => p.status === "echec" && p.nextAttemptAt).map((p) => p.summary)).toEqual(["Actualité 901"]);
  expect(queue.filter((p) => p.status === "planifie").map((p) => p.summary)).toEqual(["Actualité 902"]);
  const stopped = queue.filter(isStoppedGooglePost);
  expect(stopped).toHaveLength(QUEUE_MAX);
  expect(stopped[0]!.summary).toBe("Actualité 0");
  expect((await marketingToday(A.ctx, est, todayParis())).alerts.map((a) => a.text)).toContain(
    "1 actualité Google à valider avant l'heure prévue.",
  );
});

it("recherche et thème dans les avis : mêmes avis, page et total (C21-256)", async () => {
  const today = todayParis();
  await db.insert(schema.reviews).values(
    Array.from({ length: 30 }, (_, i) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      source: "google",
      createdBy: A.userId,
      reviewedOn: today,
      rating: 4,
      author: i % 2 ? "Maël Essai" : "Autre",
      text: i % 3 ? "Service rapide" : "Très belle terrasse",
      fingerprint: `volume-${i}`,
    })),
  );
  const read = (o: { q?: string; theme?: string; page?: number }) =>
    listReviews(A.ctx, { selection: est, perPage: 10, ...o }, today);
  const mael = await read({ q: "essai mael", page: 2 });
  expect([mael.total, mael.rows.length]).toEqual([15, 5]);
  expect(mael.rows.every((r) => r.author === "Maël Essai" && r.establishmentName)).toBe(true);
  const service = await read({ theme: "service" });
  expect(service.total).toBe(20);
  expect(service.rows[0]!.themes).toContain("service");
  expect((await read({ theme: "service", q: "mael" })).total).toBe(10);
});
