/** IA.LTAIR : questions neuves du tour 80 (CA15-140 à 147, C15-869 à 896). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createExpense } from "@/lib/services/finance/expenses";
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
      rowHash: `tour80-${nom}-${n}`,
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
  A = await makeTenant("Tour80");
  B = await makeTenant("Tour80b");
  await adresse(A, "Brasserie Essai", ventes(false));
  await adresse(
    A,
    "Café Essai",
    ventes(false).map((x) => [x[0], "60.00", x[2], 2, "Café"] as const),
  );
  const est = await adresse(B, "Bistrot Essai", ventes(true));
  for (const [mois, energie] of [
    ["2026-10", "400"],
    ["2026-11", "300"],
  ] as const)
    for (const [category, amountHt] of [
      ["energy", energie],
      ["rent", "1000"],
    ] as const)
      await createExpense(B.ctx, {
        establishmentId: est,
        category,
        label: "Charge fictive",
        periodStart: `${mois}-01`,
        periodEnd: mois === "2026-10" ? "2026-10-31" : "2026-11-30",
        amountHt,
        vatRate: "0",
        dataStatus: "real_unvalidated",
      } as never);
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
  await db.insert(schema.reservations).values(
    [6, 2].map((covers) => ({
      organizationId: B.org.id,
      establishmentId: est,
      day: "2026-12-24",
      time: "20:00",
      startsAt: new Date("2026-12-24T19:00:00Z"),
      endsAt: new Date("2026-12-24T21:00:00Z"),
      covers,
      name: "Essai",
      phone: "0100000000",
      createdBy: B.userId,
      status: "confirmee" as const,
    })),
  );
  // Lou travaille deux dimanches, un mardi et un samedi de décembre, de 18 h à 23 h.
  await db.insert(schema.shifts).values(
    ["2026-12-06", "2026-12-13", "2026-12-15", "2026-12-26"].map((date) => ({
      organizationId: B.org.id,
      establishmentId: est,
      employeeId: equipe[0]!,
      date,
      team: "Salle",
      startTime: "18:00",
      endTime: "23:00",
      createdBy: B.userId,
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

describe("la relecture du tour 79", () => {
  it("combien je gagnerai en 2027 : pas d'année entière inventée (CA15-140)", async () => {
    for (const q of ["Combien je gagnerai en 2027 ?", "Combien on gagnera l'année prochaine ?"]) {
      const b = await seul(q);
      expect(b.portee).toContain("2027");
      expect(b.certitude).toBe("absente");
    }
  });
  it("le jour qui marchera le mieux et le bénéfice de janvier (CA15-141)", async () => {
    const jour = await seul("Quel jour marchera le mieux en janvier ?");
    expect(jour.portee).toContain("2027");
    expect(jour.certitude).toBe("partielle");
    const b = await seul("Quel bénéfice pour janvier ?");
    expect(b.portee).toContain("janvier 2027");
    expect(b.certitude).not.toBe("sure");
    expect((await seul("Quel bénéfice pour novembre ?")).portee).toContain("novembre 2026");
  });
  it("une prévision, une autre adresse, puis « mieux que cette année » (CA15-142)", async () => {
    const b = await seul("CA prévu au Café en février", "et à la Brasserie ?", "ce sera mieux que cette année ?");
    expect(b.sujet).toBe("prevision_ca");
    expect(b.portee).toContain("février 2027");
    expect(b.portee).toContain("Brasserie Essai");
    expect(plat(b.texte)).toContain("(février 2026)");
  });
  it("est-ce que je perdrai de l'argent en août : une estimation (CA15-143)", async () => {
    const b = await seul("Est-ce que je perdrai de l'argent en août ?");
    expect(b.portee).toContain("2027");
    expect(b.certitude).not.toBe("sure");
  });
});

describe("ce qui vient, et non ce qui est passé", () => {
  it.each([
    ["CA prévu cet été", "2027"],
    ["CA prévu l'année prochaine", "2027"],
    ["CA du trimestre prochain", "31 mars 2027"],
  ])("%s", async (q, quand) => {
    const b = await seul(q);
    expect(b.sujet).toBe("prevision_ca");
    expect(b.portee).toContain(quand);
  });
  it("au-delà de 92 jours, la limite est dite", async () =>
    expect((await seul("CA prévu en 2027")).texte).toContain("Je ne prévois que 92 jours"));
  it("les couverts prévus", async () =>
    expect((await seul("On fera combien de couverts en février ?")).texte).toMatch(/^Environ .+ couverts/));
  it("le jour le moins fort de la semaine prochaine", async () =>
    expect((await seul("Quel jour sera le moins fort la semaine prochaine ?")).texte).toMatch(
      /^Le plus calme devrait être le dimanche/,
    ));
  it("le samedi prochain se compare au samedi dernier", async () =>
    expect((await seul("CA samedi prochain contre samedi dernier")).texte).toContain("par rapport au samedi"));
  it("les jours fériés de l'année prochaine", async () => {
    const b = await seul("Jours fériés l'année prochaine");
    expect(b.titre).toBe("Jours fériés");
    expect(b.texte).toContain("2027");
  });
  it.each([
    ["Dans combien de jours est Pâques ?", "28 mars 2027"],
    ["Combien de temps avant le 14 juillet ?", "14 juillet 2027"],
    ["Noël est dans combien de jours ?", "C'est demain, le vendredi 25 décembre 2026"],
  ])("%s", async (q, texte) => expect((await seul(q)).texte).toContain(texte));
});

describe("les ventes demandées, et non un total voisin", () => {
  it("deux jours de la semaine dernière", async () => {
    const r = await poserA(A, "Le chiffre de mardi et mercredi de la semaine dernière");
    expect(r.map((b) => (b.portee ?? "").split(" · ")[0])).toEqual([
      "mardi 15 décembre 2026",
      "mercredi 16 décembre 2026",
    ]);
  });
  it("la pire semaine d'abord", async () => {
    expect((await seul("Ma pire semaine de l'année")).texte).toMatch(/^Votre semaine la plus faible/);
    expect((await seul("Ma meilleure semaine de l'année", "et la pire ?")).texte).toMatch(
      /^Votre semaine la plus faible/,
    );
    expect((await seul("Ma plus grosse semaine depuis juin")).titre).toBe("Ventes par semaine");
  });
  it("trois mois côte à côte", async () =>
    expect((await seul("Compare octobre, novembre et décembre")).titre).toBe("Ventes mois par mois"));
  it("je peux finir le mois à un montant", async () =>
    expect((await seul("Je peux finir le mois à 250000 ?")).titre).toMatch(/^Pour faire/));
  it("les produits à arrêter : les moins vendus", async () =>
    expect((await seul("Quels produits je dois arrêter de vendre ?")).titre).toBe("Produits les moins vendus"));
  it("des cafés par jour en moyenne", async () =>
    expect((await dire("Combien de cafés par jour en moyenne ?")).texte).toContain("En moyenne 1 par jour"));
});

describe("un calcul demandé est fait", () => {
  it("un plat vendu 12 €, à 30 % de coût matière", async () => {
    const b = await dire("Un plat à 12 euros avec 30 % de coût matière, ça coûte combien ?");
    expect(b.sujet).toBe("calcul");
    // 12 € TTC, 10 % de TVA : 10,91 € HT, dont 30 %.
    expect(plat(b.texte)).toContain("3,27 €");
  });
  it.each([
    "Combien de temps il me faut pour rembourser un prêt de 50000 à 1000 par mois ?",
    "Rembourser 50000 à 1000 par mois, combien de temps ?",
  ])("%s", async (q) => {
    const b = await dire(q);
    expect(b.texte).toMatch(/^50 mois/);
    expect(b.texte).toContain("sans compter les intérêts");
  });
});

describe("une règle utile, ou une limite dite", () => {
  it.each([
    ["Je peux payer un extra au noir ?", "Payer sans déclarer"],
    ["Durée maximum d'un CDD", "Durée d'un CDD"],
    ["Combien de temps je peux garder un salarié en CDD ?", "Durée d'un CDD"],
    ["Je passe Lou à 35h, ça change quoi ?", "Changer la durée du contrat"],
    ["Je donne quoi à un salarié qui part ?", "Quand un salarié part"],
    ["Quel est le numéro de l'URSSAF ?", "Appeler l'Urssaf"],
    ["Quelle amende si je n'affiche pas les allergènes ?", "Allergènes non affichés"],
    ["Fermeture de caisse, il manque 20 euros", "La caisse ne tombe pas juste"],
    ["Combien font les autres restaurants ?", "Les autres restaurants"],
    ["On ouvre à quelle heure demain ?", "Heures d'ouverture"],
    ["Le plus gros ticket de la semaine", "Un ticket en particulier"],
    ["Combien me coûte un service du midi ?", "Bénéfice d'un service"],
    ["Je perds combien le soir ?", "Bénéfice d'un service"],
  ])("%s → %s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("la plus grosse table reste une réservation", async () =>
    expect((await dire("Quelle est ma plus grosse table ce soir ?")).texte).toMatch(/^La plus grosse : 6 couverts/));
  it("les réservations du nouvel an : les deux jours", async () => {
    const b = await dire("Une table pour le nouvel an ?");
    expect(b.sujet).toBe("reservations");
    expect(b.portee).toContain("du 31 décembre 2026 au 1er janvier 2027");
  });
  it("l'horaire d'une personne, et celui qui n'en a pas", async () => {
    expect((await dire("Lou finit à quelle heure samedi ?")).texte).toContain("de 18:00 à 23:00");
    expect((await dire("Lou et Yanis samedi")).texte).toContain("Aucun horaire prévu pour Yanis");
  });
  it("les produits livrés demain sont attendus, ceux d'hier sont reçus", async () => {
    expect((await dire("Quels produits sont livrés demain ?")).titre).toBe("Livraisons attendues");
    expect((await dire("Quels produits sont arrivés hier ?")).titre).toBe("Livraisons reçues");
  });
  it("quel restaurant a le plus d'achats : un par adresse", async () =>
    expect((await poserA(A, "Quel restaurant fait le plus d'achats ?")).length).toBeGreaterThan(1));
  it("mon électricité a augmenté ? mon loyer ? : ce poste, et non toutes les charges", async () => {
    expect(plat((await dire("Mon électricité a augmenté en novembre ?")).texte)).toContain("en baisse, −25,0 %");
    expect(plat((await dire("Mon loyer en novembre", "il a baissé ?")).texte)).toContain(": stable par rapport");
  });
  it("un loyer en retard : le paiement n'est pas vérifié, et c'est dit", async () => {
    const b = await dire("Mon loyer de novembre est en retard ?");
    expect(b.texte).toContain("Je ne sais pas si c'est payé");
    expect(b.certitude).toBe("partielle");
  });
});

describe("une question au futur ne répond jamais sur une période finie (CA15-144 à 147)", () => {
  it.each([
    "Combien je vais faire cet été ?",
    "Prévision pour le 14 juillet",
    "Combien on va vendre le 14 juillet ?",
    "Combien vais-je faire au premier trimestre ?",
    "Combien de clients on aura en septembre ?",
    "Ce qu'on va faire en octobre",
    "Quel chiffre pour Pâques ?",
    "Combien je ferai de couverts en avril ?",
  ])("%s", async (q) => {
    const b = await seul(q);
    expect(b.sujet).toBe("prevision_ca");
    expect(b.portee).toContain("2027");
    expect(b.certitude).not.toBe("sure");
  });
  it.each(["Combien il me restera en janvier ?", "Mon bénéfice prévu en juin", "Combien je gagnerai cet été ?"])(
    "%s",
    async (q) => {
      const b = await seul(q);
      expect(b.portee).toContain("2027");
      expect(b.certitude).not.toBe("sure");
    },
  );
  it("le passé dit reste le passé", async () => {
    expect((await seul("Combien on a fait pour la Saint-Valentin ?")).portee).toContain("14 février 2026");
    expect((await seul("Je vais regarder les ventes de juillet")).portee).toContain("juillet 2026");
  });
  it("le deuxième semestre 2027 commence en juillet", async () =>
    expect((await seul("Combien de chiffre au deuxième semestre 2027 ?")).portee).toContain("1er juillet"));
  it("janvier face à décembre entier, mars face au février qui vient", async () => {
    expect(plat((await seul("Janvier sera mieux que décembre ?")).texte)).toContain(
      "par rapport à décembre 2026 en entier",
    );
    expect(plat((await seul("Mars sera meilleur que février ?")).texte)).toContain("par rapport à février 2027, prévu");
  });
  it("l'année prochaine se compare aux mêmes jours, un an avant", async () =>
    expect(plat((await seul("L'année prochaine sera meilleure ?")).texte)).toContain("par rapport à un an avant"));
  it("le jour où un montant sera atteint", async () => {
    const b = await seul("Quand est-ce que j'atteindrai 11 000 € ce mois-ci ?");
    expect(b.texte).toMatch(/^Sans doute le .+ si les ventes suivent la prévision/);
    expect(b.certitude).toBe("partielle");
  });
  it("les produits ne se prévoient pas, et c'est dit", async () =>
    expect((await seul("Quel plat se vendra le mieux en janvier ?")).texte).toMatch(/^Je ne prévois pas ce détail/));
  // CA15-148 : « prochain » avant le nom se lit comme après.
  it.each([
    ["CA du prochain trimestre", "1er janvier au 31 mars 2027"],
    ["CA du trimestre à venir", "1er janvier au 31 mars 2027"],
    ["La paie du prochain trimestre", "1er janvier au 31 mars 2027"],
    ["Combien coûteront les salaires au prochain semestre ?", "1er janvier au 30 juin 2027"],
    ["CA du semestre dernier", "1er janvier au 30 juin 2026"],
    ["CA du prochain week-end", "26 au 27 décembre 2026"],
    ["Mon bénéfice au prochain trimestre ?", "1er janvier au 31 mars 2027"],
  ])("%s : %s", async (q, dit) => expect((await seul(q)).portee).toContain(dit));
  // CA15-149 : seules les ventes sont prévues, la réponse le dit au lieu de donner un autre chiffre.
  it.each([
    ["Ma marge sera de combien en avril ?", "marge", "Je ne prévois pas la marge"],
    ["Mon coût matière sera de combien en avril ?", "matiere", "Je ne prévois pas le coût des marchandises"],
    ["Quelles charges fixes l'année prochaine ?", "charges", "Je ne prévois pas vos charges"],
    ["Mon loyer le mois prochain", "charges", "Je ne prévois pas vos charges"],
  ])("%s", async (q, sujet, dit) => {
    const b = await seul(q);
    expect(b.sujet).toBe(sujet);
    expect(b.portee).toContain("2027");
    expect(b.texte).toContain(dit);
    expect(b.certitude).toBe("absente");
  });
  it("une charge déjà notée sur l'année qui vient n'est pas tout ce qu'il y aura à payer", async () => {
    const site = (await db.select().from(schema.establishments)).find((e) => e.organizationId === A.org.id)!;
    await createExpense(A.ctx, {
      establishmentId: site.id,
      category: "insurance",
      label: "Charge fictive",
      periodStart: "2027-01-01",
      periodEnd: "2027-12-31",
      amountHt: "933.24",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    } as never);
    const b = await seul("Quelles charges fixes l'année prochaine ?");
    expect(plat(b.texte)).toMatch(/^Cette période n'a pas commencé : voici seulement ce qui est déjà noté/);
    expect(plat(b.texte)).toContain("933,24 €");
    expect(b.certitude).toBe("partielle");
  });
  it("les salaires de la semaine prochaine ne sont pas les ventes prévues", async () =>
    expect((await seul("Salaires de la semaine prochaine")).sujet).toBe("personnel"));
});
