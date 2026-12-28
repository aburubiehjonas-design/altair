import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createCanvas } from "@napi-rs/canvas";
import { db, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { gatherCommonFacts } from "@/lib/services/marketing/post-facts";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { generateAutoPosts, saveSocialAuto, type SocialAutoInput } from "@/lib/services/marketing/social-auto";
import { linkXhsAccount, saveXhsSettings } from "@/lib/services/marketing/xiaohongshu";
import { prepareXhsPosts } from "@/lib/services/marketing/xiaohongshu-auto";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { setProductMapping } from "@/lib/services/purchasing/sales-recipes";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const NOW = new Date("2026-10-06T08:00:00Z");
const P = schema.socialPosts,
  M = schema.mediaAssets;
const AUTO: SocialAutoInput = {
  enabled: true,
  networks: ["facebook"],
  mode: "weekdays",
  weekdays: [3],
  perWeek: 1,
  time: "12:00",
  srcPhotos: true,
  srcClosures: true,
  srcBestSellers: false,
  srcSeasonal: false,
  srcReviews: false,
  requireApproval: false,
};
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const posts = () => db.select().from(P).where(eq(P.establishmentId, est)).orderBy(P.scheduledAt);
async function photo(title: string, createdAt: string) {
  const canvas = createCanvas(640, 480);
  canvas.getContext("2d").fillRect(0, 0, title.length * 9, 50);
  const data = Buffer.from(await canvas.encode("jpeg"));
  await db.insert(M).values({
    organizationId: A.org.id,
    establishmentId: est,
    title,
    source: "upload",
    mime: "image/jpeg",
    data,
    size: data.length,
    sha256: createHash("sha256").update(title).digest("hex"),
    createdAt: new Date(createdAt),
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour36", "owner", ["haccp", "rh", "achats", "marketing"]);
  const c = await createCompany(A.ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(A.ctx, { companyId: c.id, name: "Le Fictif" })).id;
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", async (u: string | URL | Request, init?: RequestInit) =>
    String(u).includes("graph.facebook.com")
      ? Response.json(
          String(u).includes("debug_token")
            ? { data: { is_valid: true } }
            : { id: "123456789", name: "Page fictive", instagram_business_account: { id: "777", username: "fictif" } },
        )
      : real(u, init),
  );
  expect(await saveMetaConnection(A.ctx, est, "EAAB".padEnd(60, "x"), "123456789")).toMatchObject({ ok: true });
});
beforeEach(async () => {
  await db.delete(P);
  await db.delete(M);
  await db.delete(schema.reservationExceptions);
});

describe("alcool : jamais mis en avant sans une personne (C04-217)", () => {
  it("photo d'une bière : à valider, avec la raison ; photo d'un plat : part seule", async () => {
    await saveSocialAuto(A.ctx, est, AUTO, NOW);
    await photo("Pinte de bière blonde", "2026-09-01");
    await generateAutoPosts(NOW);
    expect((await posts())[0]).toMatchObject({
      status: "a_valider",
      lastError: expect.stringMatching(/L'abus d'alcool est dangereux pour la santé/),
    });
    await db.delete(P);
    await db.delete(M);
    await photo("Coq au vin", "2026-09-01");
    await generateAutoPosts(NOW);
    expect((await posts())[0]).toMatchObject({ status: "planifie", lastError: null });
  });

  it("boisson de la carte au nom maison, ou apéro : à valider aussi (CA04-04)", async () => {
    const f = await saveRecipe(A.ctx, null, {
      name: "Le Soir Fictif",
      course: "boisson",
      portions: "1",
      sellingPriceTtc: "10,00",
      lines: [],
    });
    await saveSocialAuto(A.ctx, est, AUTO, NOW);
    for (const title of ["Le soir fictif", "Pichet de rouge", "Apéro entre amis"]) {
      await db.delete(P);
      await db.delete(M);
      await photo(title, "2026-09-01");
      await generateAutoPosts(NOW);
      expect((await posts())[0], title).toMatchObject({ status: "a_valider" });
    }
    await db.delete(schema.recipes).where(eq(schema.recipes.id, f.id));
  });

  it("une fermeture prend une autre photo que celle du verre de vin, et part seule", async () => {
    await photo("Verre de vin rouge", "2026-09-01");
    await photo("Tarte aux pommes", "2026-09-02");
    await db.insert(schema.reservationExceptions).values({
      organizationId: A.org.id,
      establishmentId: est,
      day: "2026-10-10",
      closed: true,
      createdBy: A.ctx.userId,
    });
    await saveSocialAuto(A.ctx, est, AUTO, NOW);
    await generateAutoPosts(NOW);
    const [tarte] = await db.select({ id: M.id }).from(M).where(eq(M.title, "Tarte aux pommes"));
    expect((await posts())[0]).toMatchObject({ source: "fermeture", status: "planifie", mediaIds: [tarte!.id] });
  });

  it("Xiaohongshu : pas de sonnerie « tout est prêt » pour une photo d'alcool", async () => {
    await photo("Verre de vin rouge", "2026-09-01");
    await linkXhsAccount(A.ctx, {
      establishmentId: est,
      name: "巴黎分店",
      profile: "https://www.xiaohongshu.com/user/profile/5ff0e6410000000001008400",
    });
    await saveXhsSettings(A.ctx, est, { autoPhotos: true, autoReady: true }, NOW, undefined, {
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      time: "19:00",
    });
    await prepareXhsPosts(NOW);
    const X = schema.xiaohongshuPosts;
    expect((await db.select().from(X).where(eq(X.establishmentId, est)))[0]).toMatchObject({
      status: "a_valider",
      remindAt: null,
    });
  });
});

describe("plats les plus vendus (C04-217, C04-218)", () => {
  it("ni café ni bière, et jamais deux semaines de suite la même liste", async () => {
    const carte: [string, string, number][] = [
      ["Café", "boisson", 900],
      ["Pinte blonde", "boisson", 800],
      ["Frites", "accompagnement", 700],
      ["Burger", "plat", 60],
      ["Tartare", "plat", 50],
      ["Tiramisu", "dessert", 40],
      ["Blanquette", "plat", 30],
      ["Soupe", "entree", 20],
    ];
    const csv = ["type_ligne;date;heure;reference;ligne;produit;code_article;quantite;montant_ttc;taux_tva"];
    for (const [i, [name, , q]] of carte.entries())
      csv.push(`article;2026-10-01;12:00;T-${i};1;${name};;${q};${q},00;10`);
    const r = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes.csv",
      content: `${csv.join("\n")}\n`,
      today: "2026-10-06",
      format: "v2",
    });
    expect(r).toMatchObject({ ok: true });
    for (const [name, course] of carte) {
      const f = await saveRecipe(A.ctx, null, { name, course, portions: "1", sellingPriceTtc: "10,00", lines: [] });
      await setProductMapping(A.ctx, { label: name, recipeId: f.id, portionsPerSale: "1" });
    }
    const facts = async (used: string[]) =>
      (
        await gatherCommonFacts(
          A.ctx,
          {
            organizationId: A.org.id,
            establishmentId: est,
            srcMenu: false,
            srcEvents: false,
            srcHours: false,
            srcBestSellers: true,
            srcSeasonal: false,
            srcReviews: false,
            reviewMinRating: 5,
          },
          "2026-10-07",
          NOW,
          db,
          new Set(used.map((k) => `meilleures_ventes|semaine-${k}`)),
        )
      ).map((f) => (f.source === "meilleures_ventes" ? f.items : f));
    expect(await facts([])).toEqual([["Burger", "Tartare", "Tiramisu"]]);
    expect(await facts(["2026-09-28"])).toEqual([["Blanquette", "Soupe"]]);
    // Plus rien de nouveau à dire : la source laisse sa place.
    expect(await facts(["2026-09-28", "2026-09-21"])).toEqual([]);
    expect(await facts(["2026-09-07"])).toEqual([["Burger", "Tartare", "Tiramisu"]]);
    // Tartare retiré de la carte : plus jamais annoncé, le suivant prend sa place (C04-296).
    await db.update(schema.recipes).set({ archivedAt: NOW }).where(eq(schema.recipes.name, "Tartare"));
    const now = await facts([]);
    expect(now[0]).toHaveLength(3);
    expect(now[0]).not.toContain("Tartare");
  });
});
