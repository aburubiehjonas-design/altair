import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { getRecipe } from "@/lib/services/purchasing/recipes-lecture";
import { saveRecipe, duplicateRecipe } from "@/lib/services/purchasing/recipes";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { dashboardTiles } from "@/lib/services/steering/dashboard";
import {
  listMedia,
  readMedia,
  recipePhotos,
  removeRecipePhoto,
  setRecipePhoto,
  uploadMedia,
  setMediaArchived,
} from "@/lib/services/marketing/media";
import { saveVisual, studioSources } from "@/lib/services/marketing/studio";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { addDays, grossQuantity } from "@/lib/finance";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createExpense } from "@/lib/services/finance/expenses";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { feeOverview, listFeeRules, saveFeeRule, setFeeRuleArchived } from "@/lib/services/purchasing/fee-rules";
import { socialInsights } from "@/lib/services/marketing/social-insights";
import { listPosts, schedulePost } from "@/lib/services/marketing/social";
import { saveSocialSettings } from "@/lib/services/marketing/social-reglages";
import { addDaysIso, parisDay, parisInstant } from "@/lib/social/rules";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// v0.164 : tuile Activité, pertes de préparation, photo du plat et médiathèque. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, carotte: string, boeuf: string;
/** Un bloc de six octets, puis la fin du fichier (IEND) : un PNG sans fin est refusé comme coupé (C04-472). */
const png = (seed: number) =>
  new Uint8Array(
    [
      [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      [0, 0, 0, 6, 0x74, 0x45, 0x58, 0x74, seed, seed + 1, seed + 2, 7, 7, 7, 0, 0, 0, 0],
      [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82],
    ].flat(),
  );
const line = (label: string, unit: "kg", quantity: string, price: string) => ({
  label,
  category: "food" as const,
  quantity,
  unit,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rentab");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Rentab SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Rentab" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeurs" })).id;
  carotte = (await createProduct(A.ctx, { name: "Carotte", unit: "kg", category: "food", defaultSupplierId: sup })).id;
  boeuf = (await createProduct(A.ctx, { name: "Bœuf", unit: "kg", category: "food", defaultSupplierId: sup })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "P-1",
    invoiceDate: "2026-11-02",
    lines: [line("Carotte", "kg", "10", "2.00"), line("Bœuf", "kg", "5", "20.00")],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Pertes de préparation par ligne de fiche", () => {
  it("quantité brute = nette ÷ (1 − perte), exacte", () => {
    expect(grossQuantity("0.200", "20")).toBe("0.25");
    expect(grossQuantity("1", null)).toBe("1");
    expect(grossQuantity("1", "0")).toBe("1");
    expect(() => grossQuantity("1", "100")).toThrow();
  });

  let bourguignon: string;
  it("le coût porte sur le brut ; la perte est gardée, versionnée et copiée", async () => {
    bourguignon = (
      await saveRecipe(A.ctx, null, {
        name: "Bourguignon",
        course: "plat",
        portions: "4",
        sellingPriceTtc: "22",
        vatRate: "0.10",
        lines: [
          { itemId: carotte, quantity: "400", unit: "g", wastePct: "20" },
          { itemId: boeuf, quantity: "800", unit: "g", wastePct: "" },
        ],
      })
    ).id;
    const r = (await getRecipe(A.ctx, bourguignon))!;
    // Carottes : 0,4 kg net ÷ 0,8 = 0,5 kg brut × 2 € = 1 € ; bœuf 0,8 kg × 20 € = 16 €.
    expect(r.cost.totalCost!.toFixed()).toBe("17.00");
    expect(r.lines.map((l) => l.line.wastePct)).toEqual(["20.00", null]);
    const [v] = await db.select().from(schema.recipeVersions).where(eq(schema.recipeVersions.recipeId, bourguignon));
    expect(v!.lines[0]).toMatchObject({ wastePct: "20" });
    const copy = await duplicateRecipe(A.ctx, bourguignon);
    expect((await getRecipe(A.ctx, copy.id))!.cost.totalCost!.toFixed()).toBe("17.00");
  });

  it("changer seulement la perte crée une nouvelle composition ; perte invalide refusée", async () => {
    await saveRecipe(A.ctx, bourguignon, {
      name: "Bourguignon",
      course: "plat",
      portions: "4",
      sellingPriceTtc: "22",
      vatRate: "0.10",
      lines: [
        { itemId: carotte, quantity: "400", unit: "g", wastePct: "50" },
        { itemId: boeuf, quantity: "800", unit: "g" },
      ],
    });
    expect((await getRecipe(A.ctx, bourguignon))!.cost.totalCost!.toFixed()).toBe("17.60");
    const versions = await db
      .select()
      .from(schema.recipeVersions)
      .where(eq(schema.recipeVersions.recipeId, bourguignon));
    expect(versions.length).toBe(2);
    await expect(
      saveRecipe(A.ctx, bourguignon, {
        name: "Bourguignon",
        course: "plat",
        portions: "4",
        vatRate: "0.10",
        lines: [{ itemId: carotte, quantity: "400", unit: "g", wastePct: "100" }],
      }),
    ).rejects.toThrow(/Perte/);
  });
});

describe("Photo du plat et médiathèque", () => {
  let recipe: string;
  beforeAll(async () => {
    recipe = (
      await saveRecipe(A.ctx, null, {
        name: "Tarte Tatin",
        course: "dessert",
        portions: "8",
        vatRate: "0.10",
        lines: [],
      })
    ).id;
  });

  it("la photo posée sur la fiche rejoint la médiathèque, reliée au plat", async () => {
    const id = await setRecipePhoto(A.ctx, recipe, png(1));
    expect((await recipePhotos(A.ctx, [recipe])).get(recipe)).toBe(id);
    const { items, tags } = await listMedia(A.ctx, { establishmentIds: [est] });
    expect(items.find((m) => m.id === id)).toMatchObject({
      source: "fiche",
      recipeName: "Tarte Tatin",
      title: "Tarte Tatin",
    });
    expect(tags).toContain("plat");
    expect((await readMedia(A.ctx, id)).mime).toBe("image/png");
  });

  it("une même image n'est gardée qu'une fois ; le Studio la range et compte son emploi", async () => {
    const again = await uploadMedia(A.ctx, { bytes: png(1), title: "Doublon", tags: "dessert, Maison" });
    expect(again.created).toBe(false);
    await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "carre",
      content: { name: "Tarte Tatin", price: "9" },
      photo: png(1),
    });
    await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "carre",
      content: { name: "Terrasse", price: "1" },
      photo: png(9),
    });
    const { items } = await listMedia(A.ctx, { establishmentIds: [est] });
    expect(items.length).toBe(2);
    const tatin = items.find((m) => m.recipeId === recipe)!;
    expect(tatin.tags).toEqual(expect.arrayContaining(["plat", "dessert", "maison"]));
    expect(tatin.usedCount).toBe(1);
    expect(items.find((m) => m.source === "studio")).toMatchObject({ establishmentId: est, usedCount: 1 });
  });

  it("le Studio propose la photo du plat et la médiathèque, les moins utilisées d'abord", async () => {
    const src = await studioSources(A.ctx, est, today());
    expect(src.recipes.find((r) => r.id === recipe)!.photoUrl).toMatch(/^\/media\//);
    await uploadMedia(A.ctx, { bytes: png(20), title: "Salle" });
    expect(src.media.length).toBe(2);
    expect((await studioSources(A.ctx, est, today())).media[0]!.title).toBe("Salle");
  });

  it("retirer la photo la détache seulement ; archive ; cloisonnement et droits", async () => {
    await removeRecipePhoto(A.ctx, recipe);
    expect((await recipePhotos(A.ctx, [recipe])).size).toBe(0);
    const { items } = await listMedia(A.ctx, { establishmentIds: [est] });
    await setMediaArchived(A.ctx, items[0]!.id, true);
    expect((await listMedia(A.ctx, { establishmentIds: [est], archived: true })).items.length).toBe(1);
    await expect(readMedia(B.ctx, items[1]!.id)).rejects.toThrow(/introuvable/);
    expect((await listMedia(B.ctx, { establishmentIds: [] })).items.length).toBe(0);
    await expect(uploadMedia({ ...A.ctx, role: "chef" }, { bytes: png(30) })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(uploadMedia(A.ctx, { bytes: new Uint8Array([1, 2, 3]) })).rejects.toThrow(/JPEG, PNG ou WebP/);
  });
});

describe("Tuile Activité de l'accueil", () => {
  it("livraisons attendues aujourd'hui et en retard, tâches et présents", async () => {
    const d = today();
    const o = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: d });
    await saveOrderDraft(A.ctx, o.id, { expectedDate: d, lines: [{ itemId: carotte, amount: "5", unitPriceHt: "2" }] });
    await sendOrder(A.ctx, o.id);
    const late = await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: d });
    await saveOrderDraft(A.ctx, late.id, {
      expectedDate: d,
      lines: [{ itemId: boeuf, amount: "1", unitPriceHt: "20" }],
    });
    await sendOrder(A.ctx, late.id);
    await db
      .update(schema.purchaseOrders)
      .set({ expectedDate: addDays(d, -3) })
      .where(
        and(eq(schema.purchaseOrders.id, late.id), eq(schema.purchaseOrders.organizationId, A.ctx.organizationId)),
      );
    const t = await dashboardTiles(A.ctx, [est], est, d);
    expect(t.activity).toMatchObject({
      present: 0,
      deliveries: 1,
      lateDeliveries: 1,
      nextSuppliers: ["Primeurs"],
      tasksDone: 0,
      tasksTotal: 0,
    });
    // Rôle sans pointeuse ni achats ni tâches : pas de tuile.
    expect((await dashboardTiles({ ...A.ctx, role: "viewer" }, [est], est, d)).activity).toMatchObject({
      present: null,
      tasksDone: 0,
    });
  });
});

describe("Note des fournisseurs", () => {
  it("calculée seule à partir des commandes et des factures, cloisonnée", async () => {
    const d = today();
    const r = (await supplierRatings(A.ctx, [est], d)).get(sup)!;
    // Une commande dépassée et non reçue : ponctualité 0/1 ; aucun autre critère mesurable.
    expect(r.criteria.punctuality).toMatchObject({ good: 0, total: 1 });
    expect(r.criteria.prices.total).toBe(0);
    expect(r.score!.toString()).toBe("0");
    expect(r.reliability).toBe("low");
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "P-2",
      invoiceDate: d,
      lines: [line("Carotte", "kg", "10", "2.50")],
    });
    expect((await supplierRatings(A.ctx, [est], d)).get(sup)!.criteria.prices).toMatchObject({ good: 0, total: 1 });
    expect((await supplierRatings(B.ctx, [], d)).size).toBe(0);
    await expect(supplierRatings(B.ctx, [est], d)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("Commissions des plateformes et redevances dans les charges", () => {
  const nov = { from: "2026-11-01", to: "2026-11-30" };
  beforeAll(async () => {
    await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "nov.csv",
      today: "2026-11-29",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement",
        "2026-11-03;T1;Cuisine;110,00;10;2;Uber Eats",
        "2026-11-03;T2;Cuisine;220,00;10;4;CB",
        "2026-11-10;T3;Cuisine;55,00;10;1;UBER EATS",
      ].join("\n"),
    });
  });

  it("plateforme repérée seule dans les ventes, puis commission calculée dans le résultat", async () => {
    const before = await feeOverview(A.ctx, [est], nov, "2026-11-29");
    expect(before.detected).toEqual([
      expect.objectContaining({ label: "Uber Eats", matchPayment: "uber", tickets: 2, amountTtc: "165.00" }),
    ]);
    await saveFeeRule(A.ctx, null, {
      establishmentId: est,
      kind: "plateforme",
      label: "Uber Eats",
      ratePct: "30",
      basis: "ttc",
      matchPayment: "uber",
      validFrom: "2026-01-01",
    });
    await saveFeeRule(A.ctx, null, {
      establishmentId: est,
      kind: "franchise",
      label: "Redevance enseigne",
      ratePct: "4",
      basis: "ht",
      validFrom: "2026-11-01",
      fixedMonthlyHt: "300",
    });
    expect((await feeOverview(A.ctx, [est], nov, "2026-11-29")).detected).toEqual([]);
    const r = await getOperatingResult(A.ctx, [est], nov);
    const cat = (c: string) => r.chargesByCategory.find((x) => x.category === c)?.amountHt;
    // 30 % de 165 € TTC = 49,50 ; redevance 4 % de 350 € HT + 300 € = 314.
    expect(cat("platform_commissions")).toBe("49.50");
    expect(cat("franchise_royalties")).toBe("314.00");
    expect(r.chargesHt.sources.join(" ")).toMatch(/Commissions et redevances calculées/);
  });

  it("une charge réelle du poste remplace l'estimation des jours couverts ; règles invalides refusées", async () => {
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "platform_commissions",
      label: "Facture Uber novembre",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      amountHt: "45",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
    const r = await getOperatingResult(A.ctx, [est], nov);
    expect(r.chargesByCategory.find((x) => x.category === "platform_commissions")?.amountHt).toBe("45.00");
    expect(r.operatingResult.warnings.join(" ")).toMatch(/remplacées? par les charges réelles/);
    await expect(
      saveFeeRule(A.ctx, null, {
        establishmentId: est,
        kind: "plateforme",
        label: "Tout",
        ratePct: "10",
        basis: "ttc",
        validFrom: "2026-01-01",
      }),
    ).rejects.toThrow(/canal ou un moyen de paiement/);
    await expect(
      saveFeeRule({ ...A.ctx, role: "viewer" }, null, {
        establishmentId: est,
        kind: "franchise",
        label: "X",
        ratePct: "1",
        basis: "ht",
        validFrom: "2026-01-01",
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      saveFeeRule(B.ctx, null, {
        establishmentId: est,
        kind: "franchise",
        label: "X",
        ratePct: "1",
        basis: "ht",
        validFrom: "2026-01-01",
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("Règles de commission : mois clôturés et doublons (C19-140, C19-141)", () => {
  const base = {
    kind: "plateforme" as const,
    label: "Deliveroo",
    ratePct: "25",
    basis: "ttc" as const,
    matchPayment: "deliveroo",
    validFrom: "2026-09-01",
  };
  const rule = async (id: string) => (await listFeeRules(A.ctx, [est])).find((r) => r.rule.id === id)?.rule;

  it("double appui : une seule règle ; la même sur les mêmes jours est refusée, à la suite elle passe", async () => {
    const [a, b] = await Promise.all([
      saveFeeRule(A.ctx, null, { ...base, establishmentId: est }),
      saveFeeRule(A.ctx, null, { ...base, establishmentId: est }),
    ]);
    expect(a).toBe(b);
    await expect(saveFeeRule(A.ctx, null, { ...base, establishmentId: est, ratePct: "28" })).rejects.toThrow(
      /existe déjà pour les mêmes ventes/,
    );
    await saveFeeRule(A.ctx, a, { ...base, establishmentId: est, validTo: "2026-10-31" });
    const next = await saveFeeRule(A.ctx, null, {
      ...base,
      establishmentId: est,
      ratePct: "28",
      validFrom: "2026-11-01",
    });
    expect(next).not.toBe(a);
    await setFeeRuleArchived(A.ctx, next, true);
    await saveFeeRule(A.ctx, a, { ...base, establishmentId: est });
    await expect(setFeeRuleArchived(A.ctx, next, false)).rejects.toThrow(/existe déjà/);
  });

  it("un mois clôturé garde sa commission : taux et archivage refusés, date de fin après lui acceptée", async () => {
    await db.insert(schema.periodCloses).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      month: "2026-09",
      snapshot: {},
      closedBy: A.ctx.userId,
    });
    const id = (await listFeeRules(A.ctx, [est])).find((r) => r.rule.label === "Deliveroo")!.rule.id;
    await expect(saveFeeRule(A.ctx, id, { ...base, establishmentId: est, ratePct: "30" })).rejects.toThrow(
      /Septembre 2026 est clôturé.*nouveau taux/s,
    );
    await expect(setFeeRuleArchived(A.ctx, id, true)).rejects.toThrow(/donnez-lui une date de fin/);
    await expect(saveFeeRule(A.ctx, id, { ...base, establishmentId: est, validTo: "2026-09-15" })).rejects.toThrow(
      /clôturé/,
    );
    await expect(
      saveFeeRule(A.ctx, null, { ...base, label: "Just Eat", matchPayment: "just eat", establishmentId: est }),
    ).rejects.toThrow(/date de début après le mois clôturé/);
    await saveFeeRule(A.ctx, id, { ...base, establishmentId: est, validTo: "2026-11-30" });
    expect(await rule(id)).toMatchObject({ validTo: "2026-11-30", ratePct: "25.00" });
    await db.delete(schema.periodCloses).where(eq(schema.periodCloses.establishmentId, est));
  });
});

describe("Réseaux sociaux : horaires, idées et anti-répétition", () => {
  const NOW = parisInstant(today(), "09:00");
  it("horaire tiré des ventes horodatées et plat le plus vendu proposé, cloisonnés", async () => {
    const [batch] = await db
      .select({ id: schema.salesImportBatches.id })
      .from(schema.salesImportBatches)
      .where(eq(schema.salesImportBatches.organizationId, A.org.id))
      .limit(1);
    const day = addDaysIso(today(), -7); // même jour de semaine qu'aujourd'hui
    await db.insert(schema.salesEntries).values(
      [1, 2, 3].map((i) => ({
        organizationId: A.org.id,
        establishmentId: est,
        batchId: batch!.id,
        businessDate: day,
        ticketRef: `S${i}`,
        amountHt: "20.00",
        vatRate: "0.1000",
        vatAmount: "2.00",
        amountTtc: "22.00",
        rowHash: `social-${i}`,
        soldTime: i === 3 ? "12:30" : "20:15",
        product: "BOURGUIGNON",
        quantity: "2",
      })),
    );
    const r = await socialInsights(A.ctx, est, NOW);
    const wd = new Date(`${today()}T12:00:00Z`).getUTCDay();
    expect(r.best[wd]).toMatchObject({ time: "18:00", method: "ventes" });
    expect(r.best[(wd + 1) % 7]).toMatchObject({ time: "11:00", method: "defaut" });
    const idea = r.ideas.find((i) => i.kind === "plat");
    expect(idea).toMatchObject({ title: "Mettre en avant « Bourguignon »" });
    // MKT-03 : une idée mène à « Programmer » à partir d'une photo (choix de Jonas du 17/12).
    expect(idea!.href).toMatch(/^\/instagram\/programmer\?e=/);
    // Audit 360° (C04-005) : « Préparer » retrouve l'idée, son texte cite le plat et le restaurant.
    expect(new URL(idea!.href!, "https://altair.test").searchParams.get("idee")).toBe(idea!.key);
    expect(idea!.caption).toMatch(/^Bourguignon, l'un des plats les plus demandés (au|aux|à) /);
    expect(r.ideas.some((i) => i.key === "rythme")).toBe(true);
    await expect(socialInsights({ ...A.ctx, role: "viewer" }, est, NOW)).resolves.toBeTruthy();
    await expect(socialInsights(B.ctx, est, NOW)).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("plat déjà publié en photo : sa légende suffit pour ne plus le proposer (C04-004)", async () => {
    const [m] = await db
      .insert(schema.socialPosts)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "manuel",
        kind: "post",
        networks: ["instagram"],
        caption: "Notre BOURGUIGNON du jour, mijoté 6 h",
        scheduledAt: new Date(NOW.getTime() - 86_400_000),
        status: "publie",
        publicToken: "t".repeat(32),
      })
      .returning({ id: schema.socialPosts.id });
    expect((await socialInsights(A.ctx, est, NOW)).ideas.some((i) => i.kind === "plat")).toBe(false);
    await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, m!.id));
    expect((await socialInsights(A.ctx, est, NOW)).ideas.some((i) => i.kind === "plat")).toBe(true);
  });

  it("même plat publié deux fois trop près : avertissement et plus d'idée pour ce plat", async () => {
    await saveSocialSettings(A.ctx, est, {
      networks: ["instagram"],
      requireApproval: true,
      autoMenu: false,
      menuTime: "11:00",
      autoEvents: false,
      eventTime: "18:00",
      closureDaysBefore: 3,
      autoReviews: false,
      reviewMinRating: 5,
      reviewTime: "17:30",
      maxPostsPerDay: 1,
      repeatDays: 10,
      autoBestTimes: true,
    });
    const v = await saveVisual(A.ctx, {
      establishmentId: est,
      template: "plat",
      format: "carre",
      content: { name: "Bourguignon", description: "Mijoté 6 h", price: "22" },
    });
    const d1 = addDaysIso(today(), 2),
      d2 = addDaysIso(today(), 5);
    const p1 = await schedulePost(
      A.ctx,
      { visualId: v, networks: ["instagram"], caption: "Bourguignon", scheduledAt: `${d1}T12:00` },
      NOW,
    );
    const p2 = await schedulePost(
      A.ctx,
      { visualId: v, networks: ["instagram"], caption: "Encore", scheduledAt: `${d2}T12:00` },
      NOW,
    );
    const p3 = await schedulePost(
      A.ctx,
      { visualId: v, networks: ["instagram"], caption: "Midi", scheduledAt: `${d2}T19:00` },
      NOW,
    );
    const posts = await listPosts(A.ctx, [est], today(), addDaysIso(today(), 10));
    const w = (id: string) => posts.find((p) => p.id === id)!.warnings.join(" ");
    expect(w(p1)).toMatch(/Même sujet publié à 3 jours d'écart \(au moins 10/);
    expect(w(p3)).toMatch(/2 publications ce jour-là \(au plus 1/);
    expect(w(p3)).toMatch(/Même sujet publié le même jour \(/);
    expect(w(p2)).toMatch(/2 publications ce jour-là/);
    const r = await socialInsights(A.ctx, est, NOW);
    expect(r.autoBestTimes).toBe(true);
    expect(r.ideas.some((i) => i.kind === "plat")).toBe(false);
    expect(parisDay(NOW)).toBe(today());
  });
});
