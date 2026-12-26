/** Finance, tour 91 (C19-274 à C19-278) : l'argent dû par les clients, la TVA d'un taux, et des questions mal comprises. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Permission } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import { repondre } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement ; les factures client sont écrites comme si Pennylane les avait données.
const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
let relie: string;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (q: string, avant: Contexte | null = null, ctx = A.ctx) => {
  const r = await repondre(ctx, q, vue, avant, NOW);
  return { ...r.blocs[0]!, texte: plat(r.blocs[0]!.texte), contexte: r.contexte };
};
const facture = (
  externalId: string,
  amount: string,
  dueDate: string,
  paymentStatus: string,
  remaining: string | null = null,
) => ({
  organizationId: A.ctx.organizationId,
  establishmentId: relie,
  kind: "customer_invoice" as const,
  externalId,
  date: "2026-12-01",
  dueDate,
  amount,
  paymentStatus,
  remaining,
  thirdParty: `Client ${externalId}`,
  raw: {},
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Clients");
  const companyId = (await createCompany(A.ctx, { legalName: "Clients fictifs SAS" })).id;
  relie = (await createEstablishment(A.ctx, { companyId, name: "Chez Nino" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Chez Lila" });
  const content = [
    "type_ligne;date;heure;reference;categorie;montant_ttc;taux_tva;montant_ht",
    "vente;2026-11-10;12:00;T1;Cuisine;1100,00;10;1000,00",
    "vente;2026-11-10;12:00;T2;Bar;240,00;20;200,00",
  ].join("\n");
  const lu = await importSalesFile(A.ctx, { establishmentId: relie, fileName: "n.csv", content, today: "2026-12-24" });
  expect(lu.ok).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

describe("argent dû par les clients", () => {
  it("sans Pennylane, garde la page à ouvrir et aucun montant", async () => {
    const b = await un("Qui me doit de l'argent ?");
    expect([b.titre, b.certitude]).toEqual(["Factures de vos clients", "absente"]);
    expect(b.texte).toContain("Je ne donne pas ce montant ici");
  });

  it("additionne les restes comme la page, dit les retards et le reste inconnu", async () => {
    await db
      .insert(schema.pennylaneRecords)
      .values([
        facture("A", "1000.0000", "2026-12-10", "unpaid"),
        facture("B", "500.0000", "2027-01-10", "partial", "120.5000"),
        facture("C", "80.0000", "2027-01-15", "partial"),
        facture("D", "900.0000", "2026-12-05", "paid", "0.0000"),
      ]);
    for (const q of [
      "Qui me doit de l'argent ?",
      "Mes clients me doivent combien ?",
      "Combien de factures clients impayées ?",
    ]) {
      const b = await un(q);
      expect(b.texte, q).toBe("1 120,50 € TTC à encaisser sur 3 factures, dont 1 en retard.");
      expect(b.certitude).toBe("partielle");
      expect(b.tableau?.lignes.map((l) => [l[0], plat(l[2]!), l[3]])).toEqual([
        ["Client A", "1 000,00 €", "En retard"],
        ["Client B", "120,50 €", "À encaisser"],
        ["Client C", "Donnée manquante", "À encaisser"],
      ]);
      expect(b.aSavoir?.join(" ")).toMatch(/1 facture au reste inconnu.*Pennylane n'est pas lu pour : Chez Lila/);
    }
  });

  it("une suite reste sur les clients, et ne passe jamais aux factures des fournisseurs", async () => {
    const debut = await un("Qui me doit de l'argent ?");
    for (const q of ["et le total ?", "et chez Nino ?", "lesquelles sont en retard ?"])
      expect((await un(q, debut.contexte)).texte, q).toContain("1 120,50 €");
    const lila = await un("et chez Lila ?", debut.contexte);
    expect(lila.texte).toBe("Donnée manquante : Pennylane n'est pas lu pour Chez Lila.");
    expect((await un("factures à payer", debut.contexte)).titre).toBe("Factures à payer");
  });

  it("sans le droit Finance, aucun montant", async () => {
    const ctx = { ...A.ctx, role: "manager" as const, permissions: new Set<Permission>(["ai.use", "sales.view"]) };
    expect(JSON.stringify(await un("Qui me doit de l'argent ?", null, ctx))).not.toMatch(/1.120,50|Client A/);
  });
});

describe("questions mal comprises", () => {
  it("la TVA d'un seul taux", async () => {
    expect((await un("Combien de TVA à 10 % en novembre ?")).texte).toBe(
      "100,00 € de TVA à 10 %, sur 1 000,00 € HT de ventes. Tous taux compris : 140,00 €.",
    );
    expect((await un("TVA à 20 % en novembre")).texte).toContain("40,00 € de TVA à 20 %, sur 200,00 € HT");
    expect((await un("TVA à 5,5 % en novembre")).texte).toContain("Aucune vente à 5,5 % n'est connue");
  });
  it.each([
    ["Montant des offerts en novembre", "Remises et offerts"],
    ["Combien je gagne sur 100 € de vente ?", "Ce qu'il reste sur 100,00 € de ventes"],
    ["Combien je dois vendre pour payer un salaire de 2000 euros ?", "Ventes pour financer 2 000,00 €"],
    ["Combien coûte la livraison en novembre ?", "Charges"],
    ["Facture pour un client", "Facture pour un client"],
  ])("« %s » : %s", async (q, titre) => {
    expect(plat((await un(q)).titre)).toBe(titre);
  });
});
