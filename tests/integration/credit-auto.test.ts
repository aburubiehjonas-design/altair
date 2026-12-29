import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { creditRequestEmailText, getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { listCreditPhotos } from "@/lib/services/finance/credit-requests-photos";
import { autoCreditFromReception, emailCreditRequest } from "@/lib/services/finance/credit-auto";
import {
  DATE_ACTION,
  recordReceptionTemperatures,
  TEMPERATURE_ACTION,
  VISUAL_ACTION,
} from "@/lib/services/haccp/reception-haccp";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { saveMailSettings } from "@/lib/services/core/mail";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string, noMail: string, saumon: string, beurre: string;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

async function deliver(
  supplierId: string,
  received: { saumon: [string, string]; beurre: [string, string] },
  opts: { backorder?: boolean; beurrePrice?: string } = {},
) {
  const po = (await createOrder(A.ctx, { establishmentId: est, supplierId, expectedDate: "2026-12-05" })).id;
  await saveOrderDraft(A.ctx, po, {
    expectedDate: "2026-12-05",
    lines: [
      { itemId: saumon, amount: "10", unitPriceHt: "20" },
      { itemId: beurre, amount: "5", unitPriceHt: opts.beurrePrice ?? "8" },
    ],
  });
  await sendOrder(A.ctx, po);
  const o = (await getOrder(A.ctx, po))!;
  await db.insert(schema.deliveryNoteScans).values({
    organizationId: A.org.id,
    establishmentId: est,
    orderId: po,
    content: PNG,
    mime: "image/png",
    size: PNG.length,
    status: "lu",
    createdBy: A.userId,
  });
  await receiveOrder(A.ctx, po, {
    receivedDate: "2026-12-05",
    deliveryNoteNumber: "BL-77",
    backorder: opts.backorder ?? false,
    lines: [
      { lineId: o.lines[0]!.line.id, receivedQuantity: received.saumon[0], receivedUnitPriceHt: received.saumon[1] },
      { lineId: o.lines[1]!.line.id, receivedQuantity: received.beurre[0], receivedUnitPriceHt: received.beurre[1] },
    ],
  });
  return { po, lines: o.lines.map((l) => l.line.id) };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Réception auto");
  const co = await createCompany(A.ctx, { legalName: "Auto SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Auto Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Marée Durand", email: "avoirs@maree.example" })).id;
  noMail = (await createSupplier(A.ctx, { name: "Crèmerie sans e-mail" })).id;
  saumon = (
    await createProduct(A.ctx, {
      name: "Saumon frais",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "20",
    })
  ).id;
  beurre = (
    await createProduct(A.ctx, {
      name: "Beurre doux",
      unit: "kg",
      category: "food",
      defaultSupplierId: sup,
      catalogPriceHt: "8",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("avoir automatique à la réception (v0.250)", () => {
  let creditId: string;
  it("écart de prix et manquant : demande créée seule, prix mercuriale / prix du BL / différence, photo du BL jointe", async () => {
    const { po } = await deliver(sup, { saumon: ["10", "22.5"], beurre: ["4", "8"] });
    const r = (await autoCreditFromReception(A.ctx, po))!;
    creditId = r.id;
    expect(r.comment).toContain("automatiquement");
    const full = (await getCreditRequest(A.ctx, r.id))!;
    expect(
      full.lines.map(({ line: l }) => [
        l.label,
        l.reason,
        l.quantity,
        l.expectedUnitPriceHt,
        l.deliveredUnitPriceHt,
        l.unitPriceHt,
        l.amountHt,
      ]),
    ).toEqual([
      ["Saumon frais", "erreur_prix", "10.0000", "20.000000", "22.500000", "2.500000", "25.0000"],
      ["Beurre doux", "manquant", "1.0000", null, null, "8.000000", "8.0000"],
    ]);
    expect(r.totalHt).toBe("33.0000");
    expect((await listCreditPhotos(A.ctx, r.id)).length).toBe(1);
    const mail = creditRequestEmailText(full, "Le Bistrot");
    expect(mail.body).toContain(
      "prix convenu 20,00 € HT, prix facturé au BL 22,50 € HT, différence 2,50 € × 10 kg = 25,00 € HT",
    );
    // Jamais deux demandes pour la même réception.
    expect(await autoCreditFromReception(A.ctx, po)).toBeNull();
  });

  it("réception conforme : aucune demande ; manquant livré plus tard (reliquat) : pas d'avoir pour ce manquant", async () => {
    const ok = await deliver(sup, { saumon: ["10", "20"], beurre: ["5", "8"] });
    expect(await autoCreditFromReception(A.ctx, ok.po)).toBeNull();
    const bo = await deliver(sup, { saumon: ["10", "20"], beurre: ["3", "8"] }, { backorder: true });
    expect(await autoCreditFromReception(A.ctx, bo.po)).toBeNull();
  });

  it("un produit offert qui manque n'empêche pas de réclamer le reste (C19-147)", async () => {
    const free = await deliver(sup, { saumon: ["8", "20"], beurre: ["0", "0"] }, { beurrePrice: "0" });
    const r = (await autoCreditFromReception(A.ctx, free.po))!;
    expect(r.totalHt).toBe("40.0000");
    expect((await getCreditRequest(A.ctx, r.id))!.lines.map(({ line: l }) => l.label)).toEqual(["Saumon frais"]);
    const only = await deliver(sup, { saumon: ["10", "20"], beurre: ["0", "0"] }, { beurrePrice: "0" });
    expect(await autoCreditFromReception(A.ctx, only.po)).toBeNull();
  });

  it("envoi d'un clic : sans boîte d'envoi rien ne part ; avec, e-mail au fournisseur avec le BL joint, demande envoyée", async () => {
    expect(await emailCreditRequest(A.ctx, creditId, "Le Bistrot")).toEqual({ emailed: false, reason: "sans_boite" });
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Le Bistrot", appPassword: "abcdabcdabcdabcd" },
      "https://altair.test",
    );
    const r = await emailCreditRequest(A.ctx, creditId, "Le Bistrot");
    expect(r).toEqual({ emailed: true, to: "avoirs@maree.example" });
    const [m] = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "demande_avoir")));
    expect(m!.toEmail).toBe("avoirs@maree.example");
    expect(m!.attachmentId).not.toBeNull();
    expect((await getCreditRequest(A.ctx, creditId))!.req.status).toBe("sent");
    await expect(emailCreditRequest(A.ctx, creditId, "Le Bistrot")).rejects.toThrow(/déjà/);
    const other = await deliver(noMail, { saumon: ["9", "20"], beurre: ["5", "8"] });
    const c2 = (await autoCreditFromReception(A.ctx, other.po))!;
    expect(await emailCreditRequest(A.ctx, c2.id, "Le Bistrot")).toEqual({ emailed: false, reason: "sans_adresse" });
  });

  it("bon de livraison de plusieurs pages : toutes les pages sur la demande, et un seul PDF au fournisseur (C03-206)", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const page = (w: number, h: number) => createCanvas(w, h).encode("jpeg", 80);
    const { po } = await deliver(sup, { saumon: ["9", "20"], beurre: ["5", "8"] });
    const S = schema.deliveryNoteScans;
    await db.delete(S).where(eq(S.orderId, po));
    const scan = async (content: Buffer, pages: string[], at: string) => {
      const [r] = await db
        .insert(S)
        .values({
          organizationId: A.org.id,
          establishmentId: est,
          orderId: po,
          content,
          mime: "image/jpeg",
          size: content.length,
          status: "lu",
          extracted: { supplierName: null, number: "BL-2P", date: null, lines: [], pages } as never,
          createdBy: A.userId,
          createdAt: new Date(at),
        })
        .returning({ id: S.id });
      return r!.id;
    };
    // Une photo plus ancienne d'un autre papier, hors du bon : elle ne part pas.
    await scan(await page(30, 30), [], "2026-12-05T08:00:00Z");
    const first = await scan(await page(60, 90), [], "2026-12-05T09:00:00Z");
    await scan(await page(90, 60), [first], "2026-12-05T09:01:00Z");
    const c = (await autoCreditFromReception(A.ctx, po))!;
    expect(await listCreditPhotos(A.ctx, c.id)).toHaveLength(2);
    expect(await emailCreditRequest(A.ctx, c.id, "Le Bistrot")).toMatchObject({ emailed: true });
    const mails = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.org.id));
    const mail = mails.find((x) => x.subject.includes(c.number))!;
    expect(mail.text).toContain("Le bon de livraison est joint (2 pages).");
    const [att] = await db
      .select()
      .from(schema.emailAttachments)
      .where(eq(schema.emailAttachments.id, mail.attachmentId!));
    expect(att!.mime).toBe("application/pdf");
    expect(att!.fileName).toMatch(/\.pdf$/);
    const { PDFDocument } = await import("pdf-lib");
    expect((await PDFDocument.load(att!.content!)).getPageCount()).toBe(2);
  });

  it("avoir créé à la main : la différence BL − mercuriale est calculée, un prix du BL inférieur est refusé", async () => {
    const r = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-12-05",
      lines: [
        {
          itemId: beurre,
          label: "Beurre doux",
          unit: "kg",
          reason: "erreur_prix",
          quantity: "4",
          unitPriceHt: "999",
          expectedUnitPriceHt: "8,00",
          deliveredUnitPriceHt: "8,75",
        },
      ],
    });
    const full = (await getCreditRequest(A.ctx, r.id))!;
    expect([full.lines[0]!.line.unitPriceHt, full.lines[0]!.line.amountHt]).toEqual(["0.750000", "3.0000"]);
    await expect(
      createCreditRequest(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        requestDate: "2026-12-05",
        lines: [
          {
            label: "Beurre doux",
            unit: "kg",
            reason: "erreur_prix",
            quantity: "4",
            unitPriceHt: "1",
            expectedUnitPriceHt: "8",
            deliveredUnitPriceHt: "7",
          },
        ],
      }),
    ).rejects.toThrow(/supérieur à 0/);
    // Autre motif : les deux prix sont ignorés, le prix saisi compte.
    const m = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-12-05",
      lines: [
        {
          label: "Beurre doux",
          unit: "kg",
          reason: "abime",
          quantity: "1",
          unitPriceHt: "8",
          expectedUnitPriceHt: "8",
          deliveredUnitPriceHt: "9",
        },
      ],
    });
    expect((await getCreditRequest(A.ctx, m.id))!.lines[0]!.line.expectedUnitPriceHt).toBeNull();
  });
});

describe("températures relevées à la réception → registre HACCP (v0.250)", () => {
  it("contrôle rattaché à la commande ; au-dessus du seuil : accepté avec réserves et action corrective", async () => {
    const { po, lines } = await deliver(sup, { saumon: ["10", "20"], beurre: ["5", "8"] });
    const c = (await recordReceptionTemperatures(A.ctx, po, [
      { lineId: lines[0]!, category: "poisson", temperature: "1,5" },
      { lineId: lines[1]!, category: "laitier", temperature: "9" },
    ]))!;
    expect([c.purchaseOrderId, c.conform, c.decision, c.correctiveAction, c.deliveryNote]).toEqual([
      po,
      false,
      "accepte_reserve",
      TEMPERATURE_ACTION,
      "BL-77",
    ]);
    const rows = await db
      .select()
      .from(schema.receptionControlLines)
      .where(eq(schema.receptionControlLines.controlId, c.id));
    expect(rows.map((r) => [r.label, r.temperature, r.tempMax, r.conform]).sort()).toEqual([
      ["Beurre doux", "9.0", "8.0", false],
      ["Saumon frais", "1.5", "2.0", true],
    ]);
    expect(await recordReceptionTemperatures(A.ctx, po, [])).toBeNull();
  });

  it("C01-395 : produit trop chaud refusé (quantité 0) : le refus déclaré est écrit, l'écart reste à fermer", async () => {
    const chaud = async (recu: { saumon: [string, string]; beurre: [string, string] }) => {
      const { po, lines } = await deliver(sup, recu);
      return (await recordReceptionTemperatures(A.ctx, po, [
        { lineId: lines[0]!, category: "poisson", temperature: "9" },
      ]))!;
    };
    const refus = "Produit non conforme refusé à la livraison, quantité reçue 0 : Saumon frais.";
    const partie = await chaud({ saumon: ["0", "20"], beurre: ["5", "8"] });
    expect([partie.decision, partie.correctiveAction, partie.conform]).toEqual(["accepte_reserve", refus, false]);
    const [ligne] = await db
      .select()
      .from(schema.receptionControlLines)
      .where(eq(schema.receptionControlLines.controlId, partie.id));
    expect([ligne!.conform, ligne!.note]).toEqual([false, "Refusé à la livraison (quantité reçue : 0)"]);
    const [gap] = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.sourceId, partie.id));
    expect(gap).toMatchObject({ source: "reception", closedAt: null });
    // Rien n'a été gardé : la livraison entière est refusée.
    const tout = await chaud({ saumon: ["0", "20"], beurre: ["0", "8"] });
    expect([tout.decision, tout.correctiveAction]).toEqual(["refuse", refus]);
    // Gardé : la décision reste à compléter.
    const garde = await chaud({ saumon: ["2", "20"], beurre: ["5", "8"] });
    expect([garde.decision, garde.correctiveAction]).toEqual(["accepte_reserve", TEMPERATURE_ACTION]);
  });

  it("C01-396 : une livraison de plus de 100 produits mesurés entre au registre", async () => {
    const c = await createReceptionControl(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      decision: "accepte",
      lines: Array.from({ length: 130 }, (_, i) => ({
        label: `Produit ${i + 1}`,
        category: "laitier",
        temperature: "3",
      })),
    });
    const rows = await db
      .select({ id: schema.receptionControlLines.id })
      .from(schema.receptionControlLines)
      .where(eq(schema.receptionControlLines.controlId, c.id));
    expect([c.conform, rows.length]).toEqual([true, 130]);
  });

  it("C01-081 : emballage abîmé sans aucune température : au registre, écart ouvert et responsables prévenus", async () => {
    const { po, lines } = await deliver(sup, { saumon: ["10", "20"], beurre: ["5", "8"] });
    const c = (await recordReceptionTemperatures(A.ctx, po, [], new Date(), db, {
      visual: "ko",
      notes: { [lines[1]!]: "carton éventré" },
    }))!;
    expect([c.purchaseOrderId, c.conform, c.declaredConform, c.decision, c.correctiveAction]).toEqual([
      po,
      false,
      false,
      "accepte_reserve",
      VISUAL_ACTION,
    ]);
    expect(c.problem).toContain("Beurre doux (carton éventré)");
    const [gap] = await db
      .select()
      .from(schema.haccpCorrectiveActions)
      .where(eq(schema.haccpCorrectiveActions.sourceId, c.id));
    expect(gap).toMatchObject({ source: "reception", closedAt: null });
    expect(gap!.detail).toContain("carton éventré");
    // Rien constaté, rien mesuré : rien n'est écrit à la place de l'équipe.
    expect(await recordReceptionTemperatures(A.ctx, po, [], new Date(), db, { visual: "ok" })).toBeNull();
    // Sans commande, un contrôle sans catégorie reste refusé.
    await expect(
      createReceptionControl(A.ctx, {
        establishmentId: est,
        supplierId: sup,
        decision: "accepte_reserve",
        declaredConform: false,
        problem: "Carton éventré",
        correctiveAction: "Produits isolés en chambre froide",
      }),
    ).rejects.toThrow(/Cochez au moins une catégorie/);
  });

  it("C01-081 : date dépassée à bonne température : l'action ne parle plus de température", async () => {
    const { po, lines } = await deliver(sup, { saumon: ["10", "20"], beurre: ["5", "8"] });
    const c = (await recordReceptionTemperatures(A.ctx, po, [
      { lineId: lines[0]!, category: "poisson", temperature: "1", dlc: "2020-01-01" },
    ]))!;
    expect([c.conform, c.correctiveAction]).toEqual([false, DATE_ACTION]);
  });
});
