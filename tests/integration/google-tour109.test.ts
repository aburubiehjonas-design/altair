import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { approveGooglePost } from "@/lib/services/marketing/google-posts";
import { REVIEW_CHANGED } from "@/lib/services/marketing/post-facts";
import { approvePost } from "@/lib/services/marketing/social";
import { addDaysIso } from "@/lib/social/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 109 : proposition préparée il y a quelques jours, devenue fausse quand la personne appuie sur « Valider » (C21-274). */
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, avis: string;
const G = schema.googlePosts,
  S = schema.socialPosts,
  R = schema.reviews,
  X = schema.reservationExceptions;
const TEXTE = "Très bon accueil, la blanquette est un régal !";
const demain = () => new Date(Date.now() + 86_400_000);
let n = 0;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("À valider", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "À valider SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
});
beforeEach(async () => {
  await db.delete(G);
  await db.delete(R);
  await db.delete(X);
  const [r] = await db
    .insert(R)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      source: "google",
      reviewedOn: "2026-11-25",
      rating: 5,
      text: TEXTE,
      fingerprint: "a1",
      createdBy: A.userId,
    })
    .returning({ id: R.id });
  avis = r!.id;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

const actualite = async (source: string, summary: string, sourceKey: string | null = avis) =>
  (
    await db
      .insert(G)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source,
        sourceKey,
        summary,
        generator: "modele",
        publicToken: `t109-${++n}`,
        status: "brouillon",
        scheduledFor: demain(),
      })
      .returning({ id: G.id })
  )[0]!.id;
const lue = async (id: string) =>
  (await db.select({ status: G.status, lastError: G.lastError }).from(G).where(eq(G.id, id)))[0]!;

describe("Tour 109 : valider une proposition devenue fausse", () => {
  it("avis changé : la raison est dite, une seconde validation la garde telle quelle", async () => {
    const id = await actualite("avis", `⭐⭐⭐⭐⭐ Merci !\n\n« ${TEXTE} »`);
    await db.update(R).set({ rating: 1 });
    await expect(approveGooglePost(A.ctx, id)).rejects.toThrow(/validez de nouveau/);
    expect(await lue(id)).toEqual({ status: "brouillon", lastError: REVIEW_CHANGED });
    await approveGooglePost(A.ctx, id);
    expect(await lue(id)).toEqual({ status: "planifie", lastError: null });
  });

  it("rien n'a changé, ou citation retirée du texte par la personne : un seul appui suffit", async () => {
    const id = await actualite("avis", `⭐⭐⭐⭐⭐ Merci !\n\n« ${TEXTE} »`);
    await approveGooglePost(A.ctx, id);
    expect((await lue(id)).status).toBe("planifie");
    await db.delete(G);
    const sans = await actualite("avis", "Merci à tous pour votre fidélité, à très bientôt.");
    await db.delete(R);
    await approveGooglePost(A.ctx, sans);
    expect((await lue(sans)).status).toBe("planifie");
  });

  it("fermeture ajoutée le jour prévu : dit avant d'inviter les clients à venir", async () => {
    const id = await actualite("saison", "🎄 Les fêtes approchent, venez nous voir !", "fetes");
    await db.insert(X).values({
      organizationId: A.org.id,
      establishmentId: est,
      day: addDaysIso(todayParis(), 1),
      closed: true,
      createdBy: A.userId,
    });
    await expect(approveGooglePost(A.ctx, id)).rejects.toThrow(/fermé ce jour-là/);
  });

  it("même règle pour une publication des réseaux sociaux", async () => {
    const [p] = await db
      .insert(S)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "avis",
        sourceKey: avis,
        networks: ["instagram"],
        caption: `⭐⭐⭐⭐⭐ Merci !\n\n« ${TEXTE} »`,
        scheduledAt: demain(),
        status: "a_valider",
        publicToken: "t109-social",
      })
      .returning({ id: S.id });
    const etat = async () =>
      (await db.select({ status: S.status, lastError: S.lastError }).from(S).where(eq(S.id, p!.id)))[0]!;
    await db.delete(R);
    await expect(approvePost(A.ctx, p!.id)).rejects.toThrow(/validez de nouveau/);
    expect(await etat()).toEqual({ status: "a_valider", lastError: REVIEW_CHANGED });
    await approvePost(A.ctx, p!.id);
    expect((await etat()).status).toBe("planifie");
  });
});
