import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { addDays } from "@/lib/finance";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { createExpense } from "@/lib/services/finance/expenses";
import { saveBudget } from "@/lib/services/finance/budget";
import { importSalesFile } from "@/lib/services/finance/sales";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { homeFigures } from "@/lib/services/steering/home-figures";
import { repondre } from "@/lib/services/steering/ialtair";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Finance, tours 185 et 186 (C19-478 à C19-485) : restaurant ajouté sans vente ; « chaque restaurant », « chaque mois ». */
let A: Awaited<ReturnType<typeof makeTenant>>;
const id: Record<"bistrot" | "futur" | "recent", string> = { bistrot: "", futur: "", recent: "" };
const NEXT = { from: "2026-12-02", to: "2026-12-15" };

async function sell(est: string, from: string) {
  const lines = ["date;reference;categorie;montant_ttc;taux_tva;couverts"];
  for (let d = from; d <= "2026-12-01"; d = addDays(d, 1)) lines.push(`${d};${from}${d};Cuisine;110,00;10;4`);
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: `${from}.csv`,
    content: lines.join("\n"),
    today: "2026-12-02",
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour185");
  const co = await createCompany(A.ctx, { legalName: "Tour 185 SAS" });
  const add = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  id.bistrot = await add("Bistrot");
  id.futur = await add("Futur");
  id.recent = await add("Récent");
  await sell(id.bistrot, "2025-09-01");
  await sell(id.recent, "2026-11-01");
});
afterAll(async () => {
  await pool.end();
});

describe("prévision du groupe (C19-478)", () => {
  it("le restaurant sans aucune vente est mis à part et nommé", async () => {
    const f = await calendarForecast(A.ctx, [id.bistrot, id.futur], NEXT);
    const alone = await calendarForecast(A.ctx, [id.bistrot], NEXT);
    expect(alone.total.value).not.toBeNull();
    expect(f.total.value).toBe(alone.total.value);
    expect(f.leftOut).toEqual([id.futur]);
    expect(f.total.warnings[0]).toBe("Sans Futur : aucune vente connue à ce jour, donc rien à prévoir.");
    expect(alone.leftOutNote).toBeNull();
  });

  it("un restaurant qui vend déjà sans année passée laisse le total manquant", async () => {
    const f = await calendarForecast(A.ctx, [id.bistrot, id.recent], NEXT);
    expect(f.total.value).toBeNull();
    expect(f.leftOut).toEqual([]);
  });

  it("aucun restaurant n'a vendu : rien n'est inventé, rien n'est mis à part", async () => {
    const f = await calendarForecast(A.ctx, [id.futur], NEXT);
    expect(f.total.value).toBeNull();
    expect(f.leftOut).toEqual([]);
  });

  it("l'accueil prévoit la fin du mois des autres, et le dit", async () => {
    const end = async (ids: string[]) =>
      (await homeFigures(A.ctx, ["finance"], ids, "2026-12-02"))!.tiles.find((t) => t.key === "fin-mois")!.figure;
    const alone = await end([id.bistrot]);
    const group = await end([id.bistrot, id.futur]);
    expect(alone.value).not.toBeNull();
    expect(group.value).toBe(alone.value);
    expect(group.warnings[0]).toContain("Sans Futur");
  });

  it("l'objectif comparé à la fin de mois ne compte pas le restaurant mis à part (C19-484)", async () => {
    const month = "2026-12";
    await saveBudget(A.ctx, { establishmentId: id.bistrot, month, revenueHt: "3100" });
    await saveBudget(A.ctx, { establishmentId: id.futur, month, revenueHt: "9000" });
    const tile = async (ids: string[]) =>
      (await homeFigures(A.ctx, ["finance"], ids, "2026-12-02"))!.tiles.find((t) => t.key === "fin-mois")!;
    expect((await tile([id.bistrot])).note).toContain("100 % de l'objectif");
    expect((await tile([id.bistrot, id.futur])).note).toBe((await tile([id.bistrot])).note);
  });
});

describe("IA.LTAIR : un chiffre pour chacun", () => {
  const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
  const ask = (...questions: string[]) => askOn("2026-12-02", ...questions);
  const askOn = async (day: string, ...questions: string[]) => {
    let before: Awaited<ReturnType<typeof repondre>>["contexte"] | null = null;
    let blocs: Awaited<ReturnType<typeof repondre>>["blocs"] = [];
    for (const q of questions) {
      const r = await repondre(A.ctx, q, vue, before, new Date(`${day}T10:00:00Z`));
      before = r.contexte;
      blocs = r.blocs;
    }
    return blocs;
  };

  it.each([
    ["Le CA de chaque restaurant en novembre", "CA par restaurant en novembre"],
    ["Les ventes de chacun de mes restaurants en novembre", "CA par restaurant en novembre"],
    ["La marge de chaque établissement en novembre", "Marge par établissement en novembre"],
    ["La TVA de chaque restaurant en novembre", "TVA par restaurant en novembre"],
  ])("« %s » répond comme « %s » (C19-482)", async (q, same) => {
    const got = await ask(q);
    expect(got.map((b) => b.texte)).toEqual((await ask(same)).map((b) => b.texte));
    expect(got.some((b) => /isoler|ne porte (?:ce|le) nom/.test(b.texte))).toBe(false);
  });

  it("« Le CA de chaque mois » : le tableau des mois (C19-483)", async () => {
    const [b] = await ask("Le CA de chaque mois");
    expect(b!.titre).toBe("Ventes par mois");
  });

  it("« Achats par mois » : une ligne par mois, le mois en cours compris (C19-485)", async () => {
    const { id: supplierId } = await createSupplier(A.ctx, { name: "Fournisseur fictif" } as never);
    for (const [invoiceDate, unitPriceHt] of [
      ["2026-10-05", "10"],
      ["2026-12-01", "3"],
    ] as const)
      await createInvoice(A.ctx, {
        establishmentId: id.bistrot,
        supplierId,
        invoiceNumber: `F-${invoiceDate}`,
        invoiceDate,
        dueDate: "2026-12-10",
        lines: [{ label: "Fictif", category: "food", quantity: "10", unit: "kg", unitPriceHt, vatRate: "20" }],
      } as never);
    const [b] = await ask("Mes achats par mois");
    expect(b!.texte.replace(/\s/g, " ")).toBe("130,00 € HT d'achats en factures, sur 2 mois avec des factures.");
    expect(b!.tableau!.lignes).toHaveLength(12);
    expect(b!.tableau!.lignes.slice(-3).map((l) => l[1]!.replace(/\s/g, " "))).toEqual([
      "100,00 €",
      "Aucune facture",
      "30,00 €",
    ]);
    expect(b!.certitude).toBe("sure");
    expect(JSON.stringify(b).match(/Pas de période/g)).toHaveLength(1);
    expect((await ask("Charges par mois", "et les achats ?"))[0]!.titre).toBe("Achats par mois");
    expect((await ask("Achats par mois", "et en 2025 ?"))[0]!.titre).toBe("Achats par mois");
  });

  it("des marchandises en charges sans leur facture : dit, et la réponse n'est plus sûre (C19-486)", async () => {
    await createExpense(A.ctx, {
      establishmentId: id.recent,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      dataStatus: "real_unvalidated",
      category: "food",
      label: "Achats fictifs",
      amountHt: "900.00",
      vatRate: "10",
    });
    const [b] = await ask("Mes achats par mois");
    expect(b!.certitude).toBe("partielle");
    expect(b!.texte.replace(/\s/g, " ")).toContain(
      "Sur 1 mois, vos charges comptent plus de marchandises que vos factures : 900,00 € HT.",
    );
    expect(b!.tableau!.lignes.at(-2)!.map((x) => x.replace(/\s/g, " "))).toEqual([
      "Novembre 2026",
      "Aucune facture",
      "900,00 €",
    ]);
  });

  it.each([
    ["Combien je vais vendre en janvier ?", "2026-12-02"],
    ["Combien je vais vendre en janvier ?", "2027-01-04"],
    ["Combien je vais vendre demain ?", "2027-01-04"],
    ["Combien de clients je vais avoir en janvier ?", "2027-01-04"],
  ])("« %s », le %s : la prévision des ventes (C19-487, C19-488)", async (q, day) => {
    expect((await askOn(day, q)).at(-1)!.titre).toBe("Prévision du chiffre d'affaires");
  });

  it("« Combien je vais gagner en janvier ? », le 4 janvier sans vente reçue : une réponse pour le mois à venir (C19-488)", async () => {
    for (const q of ["Combien je vais gagner en janvier ?", "Est-ce que je serai dans le rouge en janvier ?"])
      expect((await askOn("2027-01-04", q))[0]).toMatchObject({
        titre: "Résultat d'une période à venir",
        portee: expect.stringMatching(/^janvier 2027/),
      });
    // Le passé garde sa réponse.
    expect((await askOn("2027-01-04", "Combien j'ai gagné en janvier ?"))[0]!.titre).toBe("Résultat estimé");
  });

  it("début de janvier sans vente reçue : chaque question d'argent a une réponse sur son sujet (C19-489 à C19-492)", async () => {
    const dit = async (q: string) => (await askOn("2027-01-04", q))[0]!;
    // Novembre a des ventes et un loyer dans ce jeu d'essai ; décembre n'en a pas.
    await createExpense(A.ctx, {
      establishmentId: id.bistrot,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      dataStatus: "real_unvalidated",
      category: "rent",
      label: "Loyer fictif",
      amountHt: "900.00",
      vatRate: "20",
    });
    const seuil = (await askOn("2026-12-02", "Quand est-ce que je serai rentable en janvier ?"))[0]!;
    expect(seuil.titre).toBe("Seuil de rentabilité");
    expect(seuil.texte).toMatch(/^Il n'y a pas encore de ventes sur cette période\./);
    expect((await dit("Quelles charges je vais payer en janvier ?")).titre).toBe("Sorties d'argent prévues");
    expect((await dit("Combien je vais acheter en janvier ?")).titre).toBe("Achats");
    expect((await dit("Combien de TVA je vais payer en février ?")).texte).toContain("Je ne peux pas encore le dire");
    expect((await dit("Quelle sera ma marge en janvier ?")).texte).toContain("Je ne prévois pas la marge");
  });

  it("« Ma pire journée de novembre, il s'est passé quoi ? » en une phrase : le compte rendu de ce jour (C19-494)", async () => {
    const [b] = await ask("Ma pire journée de novembre, il s'est passé quoi ?");
    expect(b!.titre).toBe("Compte rendu");
    expect(b!.texte).toMatch(/^Votre journée la plus faible : /);
    expect((await ask("Ma pire journée de novembre"))[0]!.titre).toBe("Journées les plus faibles");
  });
});
