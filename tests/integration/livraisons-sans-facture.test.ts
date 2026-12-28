import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { getOrder } from "@/lib/services/purchasing/orders-lecture";
import { receiveOrder } from "@/lib/services/purchasing/orders-reception";
import { createProduct } from "@/lib/services/purchasing/products";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre } from "@/lib/services/steering/ialtair";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
const nov = { from: "2026-11-01", to: "2026-11-30" };
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Livraisons");
});
afterAll(async () => {
  await pool.end();
});

describe("Livraisons reçues sans facture (C19-217)", () => {
  it("dites dans le résultat estimé sans être comptées, puis plus rien dès que la facture existe", async () => {
    const co = await createCompany(A.ctx, { legalName: "Fiable Nantes SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiable Nantes" })).id;
    const primeur = (await createSupplier(A.ctx, { name: "Primeur Nantais" })).id;
    const beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
    const o = (await createOrder(A.ctx, { establishmentId: e, supplierId: primeur, expectedDate: "2026-11-12" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2026-11-12",
      lines: [{ itemId: beurre, amount: "10", unitPriceHt: "8" }],
    });
    await sendOrder(A.ctx, o);
    await receiveOrder(A.ctx, o, {
      receivedDate: "2026-11-12",
      lines: [
        {
          lineId: (await getOrder(A.ctx, o))!.lines[0]!.line.id,
          receivedQuantity: "10",
          receivedUnitPriceHt: "8.15",
        },
      ],
    });
    const dit = async (p = nov) =>
      JSON.stringify((await getOperatingResult(A.ctx, [e], p)).operatingResult.warnings).match(
        /[^"]*livraisons? reçues? sans facture[^"]*/,
      )?.[0] ?? null;
    expect(await dit()).toMatch(/^1 livraison reçue sans facture \(81,50 € HT : Primeur Nantais\)/);
    expect((await getOperatingResult(A.ctx, [e], nov)).costOfGoods.value).toBeNull(); // jamais ajoutée d'office
    // C19-220 : IA.LTAIR donne la même mise en garde que la page.
    const poser = (q: string) =>
      repondre(
        A.ctx,
        q,
        { view: viewOf({ modulePacks: PACKS.map((x) => x.code) }), isDemo: false },
        null,
        new Date("2026-12-05T11:00:00Z"),
      );
    const ia = await poser("quel est mon bénéfice de novembre 2026 à Fiable Nantes");
    expect(JSON.stringify(ia)).toContain("livraison reçue sans facture (81,50 € HT : Primeur Nantais)");
    expect(await dit({ from: "2026-12-01", to: "2026-12-31" })).toBeNull();
    // Facture du même fournisseur, sans lien avec la commande (relevé de fin de mois) : plus d'avertissement.
    const f = await createInvoice(A.ctx, {
      establishmentId: e,
      supplierId: primeur,
      invoiceNumber: "NAN-1",
      invoiceDate: "2026-11-30",
      lines: [{ label: "Beurre", category: "food", quantity: "10", unit: "kg", unitPriceHt: "8.15", vatRate: "5,5" }],
    });
    expect(await dit()).toBeNull();
    await cancelInvoice(A.ctx, { id: f.id, reason: "essai" });
    expect(await dit()).not.toBeNull();
  });

  it("reçue sans prix connu : signalée avec un montant à confirmer, alors qu'elle passait inaperçue (C03-340)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Fiable Brest SAS" });
    const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiable Brest" })).id;
    const criee = (await createSupplier(A.ctx, { name: "Criée du Port" })).id;
    const raie = (await createProduct(A.ctx, { name: "Raie", unit: "kg", category: "food" })).id;
    const o = (await createOrder(A.ctx, { establishmentId: e, supplierId: criee, expectedDate: "2026-11-12" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2026-11-12",
      lines: [{ itemId: raie, amount: "4", unitPriceHt: "0" }],
    });
    await sendOrder(A.ctx, o);
    await receiveOrder(A.ctx, o, {
      receivedDate: "2026-11-12",
      lines: [
        { lineId: (await getOrder(A.ctx, o))!.lines[0]!.line.id, receivedQuantity: "4", receivedUnitPriceHt: "0" },
      ],
    });
    expect((await getOperatingResult(A.ctx, [e], nov)).operatingResult.warnings.join(" ")).toContain(
      "1 livraison reçue sans facture (montant à confirmer : Criée du Port)",
    );
  });
});
