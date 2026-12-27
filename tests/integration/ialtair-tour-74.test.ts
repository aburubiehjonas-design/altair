/** IA.LTAIR : questions neuves du tour 74 (C15-724 à 742, CA15-129 et 130). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import type { Permission } from "@/lib/auth/permissions";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createEmployee } from "@/lib/services/team/team";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let A: Locataire, B: Locataire;
const poserA = async (t: Locataire, ...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(t.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poserA(B, ...questions))[0]!;
const seul = async (...questions: string[]) => (await poserA(A, ...questions))[0]!;
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number, string])[],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  const [lot] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: t.org.id,
      establishmentId,
      source: "csv_altair_v2",
      fileName: "ventes.csv",
      fileSha256: "0".repeat(64),
      rowCount: jours.length,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: jours[0]![0],
      periodTo: jours.at(-1)![0],
      status: "completed",
      importedBy: t.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, ht, service, covers, product], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product,
      covers,
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service,
      formatVersion: 2,
      rowHash: `tour74-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Du lundi au samedi : 100 € et 4 couverts le midi, 200 € et 5 couverts le soir. Le dimanche, le midi seul. */
function ventes(sansService: boolean) {
  return Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n)).flatMap((d) => {
    const j = new Date(`${d}T12:00:00Z`).getUTCDay();
    // Le samedi soir est passé de 600 € en octobre à 450 € en novembre.
    const soir = j === 5 ? "400.00" : j === 6 ? (d < "2026-11-01" ? "600.00" : "450.00") : "200.00";
    return [
      [d, "100.00", "Midi", 4, "Formule midi"] as const,
      ...(j ? [[d, soir, "Soir", 5, "Plat du soir"] as const] : []),
      ...(sansService ? [[d, "50.00", null, 2, "Café"] as const] : []),
    ];
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour74");
  B = await makeTenant("Tour74b");
  await adresse(A, "Brasserie Essai", ventes(false));
  const est = await adresse(B, "Bistrot Essai", ventes(true));
  const cremerie = (await createSupplier(B.ctx, { name: "Crèmerie Essai" })).id;
  for (const [invoiceDate, beurre] of [
    ["2026-06-10", "7.00"],
    ["2026-09-08", "8.00"],
    ["2026-12-01", "10.00"],
    ["2026-12-15", "10.00"],
  ] as const)
    await createInvoice(B.ctx, {
      establishmentId: est,
      supplierId: cremerie,
      invoiceNumber: `F-${invoiceDate}`,
      invoiceDate,
      lines: [
        ["Beurre doux", beurre],
        ["Farine", "1.00"],
      ].map(([label, unitPriceHt]) => ({
        label: label!,
        category: "food" as const,
        quantity: "10",
        unit: "kg",
        unitPriceHt: unitPriceHt!,
        vatRate: "5.5",
        trackPrice: true,
      })),
    });
  const equipe: string[] = [];
  for (const [firstName, weeklyHours, team, position] of [
    ["Lou", "24", "Salle", "Serveuse"],
    ["Yanis", "35", "Cuisine", "Commis de cuisine"],
    ["Camille", "39", "Cuisine", "Chef de cuisine"],
  ] as const)
    equipe.push(
      (
        await createEmployee(B.ctx, {
          establishmentId: est,
          team,
          firstName,
          birthName: "Fictif",
          contract: { kind: "cdi", startDate: "2025-11-03", position, weeklyHours, hourlyRateGross: "13" },
        })
      ).id,
    );
  await db.insert(schema.planningAbsences).values(
    [
      [equipe[0]!, "2026-03-03", "conge_paye"],
      [equipe[0]!, "2026-03-04", "conge_paye"],
      [equipe[1]!, "2026-04-07", "conge_paye"],
      // Un dimanche au milieu du congé : posé, mais jamais décompté du solde (C02-255).
      [equipe[1]!, "2026-04-12", "conge_paye"],
      [equipe[2]!, "2026-04-08", "maladie"],
      // Posé, mais pas encore pris.
      [equipe[2]!, "2026-12-30", "conge_paye"],
    ].map(([employeeId, date, kind]) => ({
      organizationId: B.org.id,
      employeeId: employeeId!,
      date: date!,
      kind: kind as "conge_paye" | "maladie",
      part: "journee" as const,
      createdBy: B.userId,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("les congés et la maladie déjà pris (CA15-129, CA15-130)", () => {
  it("une personne : ses jours passés, et ce motif seulement", async () => {
    expect(plat((await dire("les congés pris par Lou")).texte)).toBe(
      "Lou Fictif : 2 jours (congés), du 03/03/2026 au 04/03/2026.",
    );
    expect(plat((await dire("combien de jours de maladie pour Camille")).texte)).toContain("1 jour (maladie)");
    // Le congé posé le 30 décembre n'est pas encore pris.
    expect(plat((await dire("combien de congés a pris Camille cette année")).texte)).toContain(
      "Aucune absence (congés)",
    );
  });
  it("un dimanche posé en congé payé n'est pas compté, comme dans le solde (C02-255)", async () =>
    expect(plat((await dire("les congés pris par Yanis")).texte)).toContain("Yanis Fictif : 1 jour (congés)"));
  it("sans « pris » ni « combien », les dates à venir", async () =>
    expect(plat((await dire("Quand est-ce que Camille est en congé ?")).texte)).toContain("30/12/2026"));
  it("un poste : les personnes de ce poste, sinon la réponse le dit", async () => {
    const b = await dire("combien de congés a pris le serveur");
    expect(b.titre).toBe("Absences : serveur, Lou Fictif");
    expect(plat(b.texte)).toContain("2 jours (congés)");
    const commis = await dire("combien de congés a pris le commis");
    expect(commis.titre).toContain("Yanis");
    expect(commis.titre).not.toContain("Lou");
    const plonge = await dire("combien de congés a pris le plongeur");
    expect(plonge.certitude).toBe("absente");
    expect(plat(plonge.texte)).toContain("Personne n'a le poste « plongeur »");
  });
  it("toute l'équipe : le total des congés payés, sans la maladie", async () => {
    const b = await dire("combien de congés pris cette année");
    expect(b.titre).toBe("Congés payés pris");
    expect(plat(b.texte)).toContain("En tout : 3 j.");
  });
  it("le motif reste réservé aux comptes qui en ont le droit", async () => {
    const permissions = new Set<Permission>(["dashboard.view", "team.view"]);
    const ctx = { ...B.ctx, role: "staff", permissions } as Locataire["ctx"];
    const [b] = await poserA({ ...B, ctx }, "combien de jours de maladie pour Camille");
    expect(b!.certitude).toBe("absente");
    expect(JSON.stringify(b)).not.toContain("08/04/2026");
  });
});

describe("un produit, par service ou par jour", () => {
  it.each(["Mes clients prennent-ils plus de formules le midi ou le soir ?", "Combien de formules le midi et le soir"])(
    "%s",
    async (q) => expect((await seul(q)).titre).toMatch(/le midi et le soir$/),
  );
  it("deux jours nommés sont comparés, et non le premier seul", async () => {
    const b = await dire("Est-ce que je vends plus de cafés le mardi ou le jeudi ?");
    expect(b.titre).toBe("Ventes : cafés, le mardi et le jeudi");
    expect(plat(b.texte)).toContain("Autant le mardi et le jeudi : 1 par jour en moyenne.");
  });
  it("un jour sans vente vaut zéro, et non un nom inconnu", async () => {
    // Le dimanche, le soir est fermé : aucun plat du soir.
    const b = await seul("combien de plat du soir vendus le dimanche");
    expect(plat(b.texte)).toContain("Aucune vente de ce produit le dimanche");
  });
  it("« samedi soir » : ce soir-là seulement", async () => {
    const b = await seul("combien de formules vendues samedi midi");
    expect(plat(b.texte)).toMatch(/^1 vendus? le midi, 100,00 € HT/);
  });
  it("le matin n'est pas mesuré : la réponse le dit", async () => {
    const b = await dire("Le café se vend mieux le matin ou l'après-midi ?");
    expect(b.certitude).not.toBe("sure");
    expect(plat(b.texte)).toContain("matin");
  });
});

describe("le prix de vente moyen", () => {
  it("divise les ventes TTC par le nombre vendu", async () => {
    // 100 € le midi et 200 € le soir, un seul article à chaque service.
    const b = await seul("Quel est le prix moyen de mes plats le 21 décembre ?");
    expect(b.titre).toBe("Prix de vente moyen : plats");
    expect(plat(b.texte)).toContain("150,00 € TTC par article vendu");
  });
  it("une famille sans vente : absente, et non zéro", async () =>
    expect((await seul("prix moyen des desserts en novembre")).certitude).toBe("absente"));
  it.each(["prix de vente moyen de la formule midi", "prix moyen du plat du soir en novembre"])(
    "%s : ce produit, et non toute la carte (CA15-131)",
    async (q) => {
      const b = await seul(q);
      expect(b.titre).toMatch(/^Prix de vente : (?:formule midi|plat du soir)/);
      expect(plat(b.texte)).toMatch(/TTC en moyenne/);
    },
  );
  it("un produit inconnu : absent, et non la moyenne de la carte", async () => {
    const b = await seul("prix de vente moyen du verre de vin");
    expect(b.certitude).toBe("absente");
    expect(b.texte).toContain("verre");
  });
  it("le prix d'achat moyen n'est pas un prix de vente", async () =>
    expect((await dire("prix d'achat moyen du beurre")).titre).not.toContain("Prix de vente moyen"));
});

describe("noter une perte, et non lire un résultat", () => {
  it.each([
    "Où je note une perte ?",
    "noter une perte",
    "J'ai jeté 3 kg de poisson, je le note où ?",
    "comment déclarer une perte ou une casse",
  ])("%s", async (q) => expect((await dire(q)).titre).toBe("Déclarer une perte ou une casse"));
  it("« combien je perds par mois » reste un chiffre", async () =>
    expect((await dire("combien je perds par mois")).sujet).toBe("resultat"));
  it("« montre-moi les pertes de la semaine » : ce qui a été jeté", async () =>
    expect((await dire("Montre-moi les pertes de la semaine")).titre).toBe("Pertes et gaspillage"));
});

describe("les règles du métier", () => {
  it.each(["Je veux embaucher un apprenti, ça coûte combien ?", "combien coûte un apprenti", "embaucher un apprenti"])(
    "%s",
    async (q) => {
      const b = await dire(q);
      expect(b.titre).toBe("Embaucher un apprenti");
      expect(plat(b.texte)).toContain("43 % de 18 à 20 ans (815,86 €)");
    },
  );
  it("un âge minimum est une règle, l'âge d'une personne reste privé", async () => {
    expect((await dire("Quel âge minimum pour travailler en salle ?")).titre).toBe("Embaucher un mineur");
    expect((await dire("quel âge a Lou")).titre).toBe("Âge d'une personne");
  });
  it("payer le primeur en espèces : la même limite que pour un fournisseur", async () => {
    expect(plat((await dire("régler 800 euros en espèces au primeur")).texte)).toMatch(/^Oui, jusqu'à 1 000 €/);
    expect(plat((await dire("payer 2000 euros en liquide au boucher")).texte)).toMatch(/^Non/);
  });
});

describe("les tournures et les suites", () => {
  it.each([
    ["Combien de temps Lou travaille par semaine en moyenne ?", "Heures de travail"],
    ["Quelle est la meilleure vente du dimanche ?", "Produits les plus vendus le dimanche"],
    ["Quel produit a disparu de mes ventes ?", "Produits qui ne se vendent plus"],
    ["quels produits baissent", "Produits en baisse"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toContain(titre));
  it.each(["et par rapport à celle d'avant ?", "qu'est-ce qui a changé ?"])(
    "après le point de la semaine : « %s » compare les deux semaines",
    async (suite) => {
      const b = await dire("Fais le point sur la semaine", suite);
      expect(b.titre).toBe("Chiffre d'affaires");
      expect(plat(b.texte)).toContain("par rapport à la semaine dernière");
    },
  );
});
