import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Finance, tour 193 (C19-497 à C19-500) : les premiers jours du mois et de l'année ; le poste d'une dépense. */
let A: Awaited<ReturnType<typeof makeTenant>>;
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
const askOn = async (day: string, q: string) =>
  (await repondre(A.ctx, q, vue, null, new Date(`${day}T10:00:00Z`))).blocs.map((b) => ({
    ...b,
    texte: b.texte.replace(/\s/g, " "),
  }));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour193");
  const co = await createCompany(A.ctx, { legalName: "Tour 193 SAS" });
  const { id: establishmentId } = await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" });
  // 100 € HT par jour, 300 € le 12 décembre, 50 € le 15.
  const ttc: Record<string, string> = { "2026-12-12": "330,00", "2026-12-15": "55,00" };
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = "2026-11-01"; d <= "2026-12-31"; d = addDays(d, 1))
    lines.push(`${d};${d};Cuisine;${ttc[d] ?? "110,00"};10;4`);
  await importSalesFile(A.ctx, {
    establishmentId,
    fileName: "ventes.csv",
    content: lines.join("\n"),
    today: "2027-01-02",
  });
  const { id: supplierId } = await createSupplier(A.ctx, { name: "Fournisseur fictif" } as never);
  await createInvoice(A.ctx, {
    establishmentId,
    supplierId,
    invoiceNumber: "F-1",
    invoiceDate: "2026-12-10",
    dueDate: "2026-12-20",
    lines: [{ label: "Tomates", category: "food", quantity: "10", unit: "kg", unitPriceHt: "3", vatRate: "5.5" }],
  } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("le 2 janvier, rien n'est encore reçu", () => {
  it.each(["Compte rendu du mois", "Compte rendu de janvier"])(
    "« %s » : décembre, et c'est dit (C19-497)",
    async (q) => {
      const [b] = await askOn("2027-01-02", q);
      // 29 jours à 100 €, un à 300 €, un à 50 €.
      expect(b!.texte).toMatch(
        /^Aucune vente n'est encore reçue pour janvier 2027\. Voici décembre 2026\. 3 250,00 € HT de ventes/,
      );
      expect(b!.portee).toContain("décembre 2026");
    },
  );

  it("la meilleure journée de l'année : celle de l'année finie (C19-498)", async () => {
    const [b] = await askOn("2027-01-02", "Quelle est ma meilleure journée de l'année ?");
    expect(b!.texte).toBe(
      "Aucune vente n'est encore reçue pour l'année 2027. Voici l'année 2026. Votre meilleure journée : samedi 12/12/2026, 300,00 € HT.",
    );
    const [pire] = await askOn("2027-01-02", "Ma pire journée du mois, il s'est passé quoi ?");
    expect(pire!.texte).toContain("15/12/2026");
  });

  it("les achats d'un produit par mois : le mois d'avant (C19-499)", async () => {
    const [b] = await askOn("2027-01-02", "Combien je dépense en tomates par mois ?");
    expect(b!.texte).toBe(
      "Aucune facture d'achat pour janvier 2027. Voici décembre 2026. 30,00 € HT d'achats « tomates », en 1 facture.",
    );
  });
});

describe("en cours de mois, rien ne change", () => {
  it("le mois en cours répond, sans phrase en plus", async () => {
    const [b] = await askOn("2026-12-21", "Compte rendu du mois");
    expect(b!.texte).toMatch(/^2 150,00 € HT de ventes/);
    const [j] = await askOn("2026-12-21", "Ma meilleure journée du mois");
    expect(j!.texte).toBe("Votre meilleure journée : samedi 12/12/2026, 300,00 € HT.");
  });

  it("une période finie sans vente reste sans vente", async () => {
    const [b] = await askOn("2026-12-21", "Compte rendu d'octobre");
    expect(b!.texte).toBe("Aucune vente n'est importée sur cette période : le compte rendu est incomplet.");
  });

  it("dépenser en tomates : les factures de ce produit (C19-499)", async () => {
    const [b] = await askOn("2026-12-21", "Combien je dépense en tomates ?");
    expect(b!.texte).toBe("30,00 € HT d'achats « tomates », en 1 facture.");
    const [futur] = await askOn("2026-12-21", "Combien je vais acheter de tomates ?");
    expect(futur!.texte).toBe(
      "Je ne prévois pas vos achats. Pour situer : 30,00 € HT d'achats « tomates », en 1 facture.",
    );
  });

  it.each([
    ["Combien j'ai dépensé en téléphone ?", "Combien je dépense en téléphone ?"],
    ["Combien j'ai payé en impôts ?", "Combien je dépense en impôts ?"],
    ["Combien j'ai dépensé en honoraires en novembre ?", "Combien je dépense en honoraires en novembre ?"],
  ])("« %s » : une charge, pas un achat de marchandises (C19-500)", async (q, same) => {
    const got = await askOn("2026-12-21", q);
    expect(got[0]!.sujet).not.toBe("achats");
    expect(got.map((b) => b.texte)).toEqual((await askOn("2026-12-21", same)).map((b) => b.texte));
  });
});
