import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier, findOrCreateSupplierByName } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createReceptionControl, type ReceptionInput } from "@/lib/services/haccp/haccp-livraisons";
import {
  countReceptionControls,
  getReceptionControl,
  listReceptionControls,
  receptionChoices,
} from "@/lib/services/haccp/haccp-livraisons-lecture";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Réception simplifiée en 2 étapes (v0.350) : catégories livrées, une température par catégorie, sans produit obligatoire. */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, metro: string;
let staff: AccessContext;
const now = new Date(Date.now() - 3_600_000);
const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const period = { from: day(new Date(now.getTime() - 86_400_000)), to: day(new Date(now.getTime() + 86_400_000)) };
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9,
]);
const base = (x: Partial<ReceptionInput> = {}): ReceptionInput => ({
  establishmentId: est,
  supplierId: metro,
  deliveryNote: "BL-778",
  decision: "accepte",
  declaredConform: true,
  ...x,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reception2");
  B = await makeTenant("Voisin2");
  const co = await createCompany(A.ctx, { legalName: "Casa SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Casa Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Casa Lyon" })).id;
  metro = (await createSupplier(A.ctx, { name: "METRO" })).id;
  staff = { ...A.ctx, role: "staff", establishmentIds: [est] };
});
afterAll(async () => {
  await pool.end();
});

describe("réception en 2 étapes", () => {
  it("METRO, 35 références : frais + surgelé + sec, deux températures, aucun produit saisi", async () => {
    const c = await createReceptionControl(
      staff,
      base({ goods: ["sec", "frais", "surgele"], temperatures: { frais: "3,2", surgele: "-19" } }),
      now,
      undefined,
      JPEG,
    );
    expect([c.conform, c.decision, c.goods, c.declaredConform]).toEqual([
      true,
      "accepte",
      ["frais", "surgele", "sec"],
      true,
    ]);
    const full = await getReceptionControl(A.ctx, c.id);
    expect(full.lines.map((l) => [l.category, l.temperature, l.tempMax, l.conform])).toEqual([
      ["frais_global", "3.2", "4.0", true],
      ["surgele", "-19.0", "-18.0", true],
    ]);
    expect(full.hasPhoto).toBe(true);
    expect(full.control.recordedBy).toBe(A.ctx.userId);
  });

  it("produits secs seuls : aucune température, aucune ligne, enregistrement accepté", async () => {
    const c = await createReceptionControl(staff, base({ goods: ["sec"] }), now);
    expect(c.conform).toBe(true);
    expect((await getReceptionControl(A.ctx, c.id)).lines).toHaveLength(0);
  });

  it("frais seul et surgelé seul : la température de la catégorie est obligatoire", async () => {
    await expect(createReceptionControl(staff, base({ goods: ["frais"] }), now)).rejects.toThrow(
      /produits frais : saisissez/,
    );
    await expect(
      createReceptionControl(staff, base({ goods: ["surgele"], temperatures: { surgele: "" } }), now),
    ).rejects.toThrow(/surgelés : saisissez/);
    expect(
      (await createReceptionControl(staff, base({ goods: ["frais"], temperatures: { frais: "4" } }), now)).conform,
    ).toBe(true);
    expect(
      (await createReceptionControl(staff, base({ goods: ["surgele"], temperatures: { surgele: "−18,5" } }), now))
        .conform,
    ).toBe(true);
  });

  it("autres : température facultative, sans seuil", async () => {
    const c = await createReceptionControl(staff, base({ goods: ["autres"], temperatures: { autres: "12" } }), now);
    expect(c.conform).toBe(true);
    expect((await getReceptionControl(A.ctx, c.id)).lines[0]!.tempMax).toBeNull();
  });

  it("plus de blocage « Produit obligatoire » : un contrôle complémentaire sans nom prend le nom de sa catégorie", async () => {
    const c = await createReceptionControl(
      staff,
      base({
        goods: ["frais"],
        temperatures: { frais: "3" },
        lines: [
          { category: "poisson", temperature: "1,8" },
          { label: "", category: "viande_hachee", temperature: "1" },
        ],
      }),
      now,
    );
    const full = await getReceptionControl(A.ctx, c.id);
    expect(full.lines.map((l) => l.label)).toEqual([
      "Produits frais de la livraison",
      "Contrôle complémentaire : Poisson",
      "Contrôle complémentaire : Viande hachée",
    ]);
  });

  it("aucune catégorie ni contrôle : refusé avec un message clair", async () => {
    await expect(createReceptionControl(staff, base({ goods: [] }), now)).rejects.toThrow(
      /Cochez au moins une catégorie/,
    );
  });

  it("frais trop chaud : non conforme, action corrective et décision exigées", async () => {
    const hot = base({ goods: ["frais", "sec"], temperatures: { frais: "7,5" } });
    await expect(createReceptionControl(staff, hot, now)).rejects.toThrow(/action corrective/);
    await expect(
      createReceptionControl(staff, { ...hot, correctiveAction: "Repris par le livreur" }, now),
    ).rejects.toThrow(/réserves/);
    const c = await createReceptionControl(
      staff,
      { ...hot, decision: "refuse", correctiveAction: "Repris par le livreur", problem: "Produits frais à 7,5 °C" },
      now,
    );
    expect([c.conform, c.decision, c.problem]).toEqual([false, "refuse", "Produits frais à 7,5 °C"]);
  });

  it("surgelé à −12 °C : non conforme", async () => {
    const c = await createReceptionControl(
      staff,
      base({
        goods: ["surgele"],
        temperatures: { surgele: "-12" },
        decision: "accepte_reserve",
        correctiveAction: "Mis à part, avoir demandé",
      }),
      now,
    );
    expect(c.conform).toBe(false);
  });

  it("déclarée non conforme (carton écrasé) : problème obligatoire, même avec des températures correctes", async () => {
    const nc = base({
      goods: ["sec"],
      declaredConform: false,
      decision: "accepte_reserve",
      correctiveAction: "Avoir demandé",
    });
    await expect(createReceptionControl(staff, nc, now)).rejects.toThrow(/décrivez le problème/);
    const c = await createReceptionControl(staff, { ...nc, problem: "Carton de farine écrasé" }, now);
    expect([c.conform, c.problem]).toEqual([false, "Carton de farine écrasé"]);
  });

  it("fournisseur saisi à la main : gardé sur le contrôle et proposé aux réceptions suivantes", async () => {
    await createReceptionControl(
      staff,
      base({
        supplierId: null,
        supplierName: "Primeur du coin",
        goods: ["frais"],
        temperatures: { frais: "5" },
        decision: "accepte_reserve",
        correctiveAction: "Mis au froid tout de suite",
      }),
      now,
    );
    expect((await receptionChoices(staff)).otherSuppliers).toContain("Primeur du coin");
  });

  it("ajouter un fournisseur avec le droit Achats : fiche créée une seule fois (nom sans casse)", async () => {
    const a = await findOrCreateSupplierByName(A.ctx, "Boucherie Martin");
    const b = await findOrCreateSupplierByName(A.ctx, "boucherie  martin");
    expect(b.id).toBe(a.id);
    await expect(findOrCreateSupplierByName(staff, "Autre")).rejects.toThrow(PermissionDeniedError);
  });
});

describe("correction historisée", () => {
  it("corrige sans modification silencieuse : l'original est annulé avec le motif, la nouvelle version le référence et garde la photo", async () => {
    const orig = await createReceptionControl(
      staff,
      base({ goods: ["frais"], temperatures: { frais: "3" }, deliveryNote: "BL-1" }),
      now,
      undefined,
      JPEG,
    );
    await expect(
      createReceptionControl(staff, base({ goods: ["frais"], temperatures: { frais: "3" }, replacesId: orig.id }), now),
    ).rejects.toThrow(/motif/);
    const fixed = await createReceptionControl(
      staff,
      base({
        goods: ["frais", "surgele"],
        temperatures: { frais: "3", surgele: "-20" },
        deliveryNote: "BL-10",
        replacesId: orig.id,
        correctionReason: "Surgelés oubliés",
      }),
      new Date(),
    );
    const before = await getReceptionControl(A.ctx, orig.id);
    expect(before.control.cancelReason).toBe("Corrigé : Surgelés oubliés");
    expect(before.control.deliveryNote).toBe("BL-1");
    expect(before.replacedById).toBe(fixed.id);
    const after = await getReceptionControl(A.ctx, fixed.id);
    expect([
      after.control.replacesId,
      after.control.deliveryNote,
      after.hasPhoto,
      after.control.receivedAt.getTime(),
    ]).toEqual([orig.id, "BL-10", true, before.control.receivedAt.getTime()]);
    await expect(
      createReceptionControl(staff, base({ goods: ["sec"], replacesId: orig.id, correctionReason: "Encore" }), now),
    ).rejects.toThrow(/déjà annulé ou corrigé/);
    const audits = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, orig.id));
    expect(audits.map((a) => a.action)).toContain("reception_control.correct");
  });
});

describe("isolation et historique", () => {
  it("un salarié limité à Paris ne réceptionne pas pour Lyon ; une autre société ne voit rien", async () => {
    await expect(createReceptionControl(staff, base({ establishmentId: est2, goods: ["sec"] }), now)).rejects.toThrow();
    const list = await listReceptionControls(A.ctx, [est], period);
    expect(list.length).toBeGreaterThan(5);
    await expect(getReceptionControl(B.ctx, list[0]!.control.id)).rejects.toThrow();
    await expect(createReceptionControl({ ...A.ctx, role: "viewer" }, base({ goods: ["sec"] }), now)).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("les pages de la liste montrent chaque contrôle une fois, même reçus à la même seconde (C10-138)", async () => {
    const list = await listReceptionControls(A.ctx, [est, est2], period);
    // Ces essais partagent l'heure `now` : sans second critère de tri, une page pourrait répéter une ligne et en perdre une.
    expect(new Set(list.map((r) => r.control.receivedAt.getTime())).size).toBeLessThan(list.length);
    expect(await countReceptionControls(A.ctx, [est, est2], period)).toBe(list.length);
    const pages = [];
    for (let debut = 0; debut < list.length; debut += 2)
      pages.push(...(await listReceptionControls(A.ctx, [est, est2], period, undefined, 2, debut)));
    expect(pages.map((r) => r.control.id)).toEqual(list.map((r) => r.control.id));
    expect(await countReceptionControls(A.ctx, [], period)).toBe(0);
    await expect(countReceptionControls(B.ctx, [est], period)).rejects.toThrow();
    await expect(countReceptionControls(staff, [est2], period)).rejects.toThrow();
  });

  it("les contrôles d'avant v0.350 (produit par produit) restent lisibles et acceptés", async () => {
    const c = await createReceptionControl(
      staff,
      {
        establishmentId: est,
        supplierId: metro,
        decision: "accepte",
        lines: [{ label: "Filet de bar", category: "poisson", temperature: "1,5", lotNumber: "L1" }],
      },
      now,
    );
    const full = await getReceptionControl(A.ctx, c.id);
    expect([full.control.goods, full.control.declaredConform, full.lines[0]!.lotNumber]).toEqual([[], null, "L1"]);
  });
});

describe("HACCP-04/05 : date de la livraison, viande hachée et poisson à part", () => {
  it("une correction le lendemain juge la DLC au jour de la livraison", async () => {
    const d0 = new Date("2026-12-10T09:00:00+01:00");
    const line = { label: "Yaourts", category: "laitier" as const, temperature: "5", dlc: "2026-12-10" };
    const orig = await createReceptionControl(staff, base({ lines: [line] }), d0);
    expect(orig.conform).toBe(true);
    const fixed = await createReceptionControl(
      staff,
      base({ lines: [{ ...line, temperature: "6" }], replacesId: orig.id, correctionReason: "Faute de frappe" }),
      new Date("2026-12-11T10:00:00+01:00"),
    );
    expect(fixed.conform).toBe(true);
  });

  it("viande hachée dans la commande : contrôle complémentaire exigé, conforme à 2 °C au plus", async () => {
    const hache = (await createProduct(A.ctx, { name: "Steak haché 15 %", unit: "kg", category: "food" })).id;
    const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: metro, expectedDate: "2026-12-12" })).id;
    await saveOrderDraft(A.ctx, po, {
      expectedDate: "2026-12-12",
      lines: [{ itemId: hache, amount: "5", unitPriceHt: "9" }],
    });
    const input = base({ purchaseOrderId: po, goods: ["frais"], temperatures: { frais: "3" } });
    await expect(createReceptionControl(staff, input, now)).rejects.toThrow(/Viande hachée dans la commande/);
    const c = await createReceptionControl(
      staff,
      {
        ...input,
        lines: [{ category: "viande_hachee", temperature: "3,5" }],
        decision: "accepte_reserve",
        correctiveAction: "Mis au froid, avoir demandé",
      },
      now,
    );
    expect(c.conform).toBe(false);
  });
});
