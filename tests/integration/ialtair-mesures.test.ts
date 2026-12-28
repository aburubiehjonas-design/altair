/** IA.LTAIR : heures, séries de jours, produits par couvert, prix qui bougent, trésorerie d'avance. Attendus posés à la main. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePlanItem } from "@/lib/services/finance/bank-tresorerie";
import { createExpense } from "@/lib/services/finance/expenses";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
const un = async (q: string, ctx = A.ctx) => {
  const b = (await repondre(ctx, q, vue, null, NOW)).blocs[0]!;
  return { ...b, texte: plat(b.texte), titre: plat(b.titre), cases: (b.tableau?.lignes ?? []).map((l) => l.map(plat)) };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mesures");
  B = await makeTenant("Voisin");
  const o = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Mesures SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Café Martin" })).id;
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId: o,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "mesures",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-09-01",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Chaque jour : 200 € à 12 h 30 et 100 € à 20 h 15. Fermé le 7 novembre. 1 000 € de plus les 5, 6, 8 novembre et les 22
  // et 23 décembre, à 1 h du matin ; le 23 décembre, le midi n'a pas d'heure.
  const forts = new Set(["2026-11-05", "2026-11-06", "2026-11-08", "2026-12-22", "2026-12-23"]);
  const lignes = [];
  for (let jour = "2026-09-01"; jour <= "2026-12-23"; jour = addDaysIso(jour, 1)) {
    if (jour === "2026-11-07") continue;
    const ventes = [
      [jour === "2026-12-23" ? null : "12:30:00", "Plat du jour", "Cuisine", 200, 10, "10"],
      ["20:15:00", "Tarte au citron", "Desserts", 100, 10, "5"],
      ...(forts.has(jour) ? [["01:10:00", "Privatisation", "Divers", 1000, 0, "1"] as const] : []),
    ] as const;
    for (const [i, [soldTime, product, category, ht, covers, quantity]] of ventes.entries())
      lignes.push({
        organizationId: o,
        establishmentId,
        batchId: batch!.id,
        businessDate: jour,
        ticketRef: `M${jour}-${i}`,
        formatVersion: 2,
        soldTime,
        product,
        category,
        quantity,
        amountHt: `${ht}.00`,
        vatRate: "0.1000",
        vatAmount: "0.00",
        amountTtc: `${ht}.00`,
        covers,
        rowHash: `mesures-${jour}-${i}`,
      });
  }
  await db.insert(schema.salesEntries).values(lignes);
  const supplierId = (await createSupplier(A.ctx, { name: "Marée des Tests" })).id;
  for (const [mois, fin] of [
    ["2026-09", "30"],
    ["2026-10", "31"],
    ["2026-11", "30"],
  ] as const) {
    await createInvoice(A.ctx, {
      establishmentId,
      supplierId,
      invoiceNumber: `M-${mois}`,
      invoiceDate: `${mois}-10`,
      lines: [
        { label: "Saumon frais", quantity: "1", unit: "kg", unitPriceHt: "500", vatRate: "5,5", category: "food" },
        { label: "Farine", quantity: "1", unit: "kg", unitPriceHt: "1500", vatRate: "5,5", category: "food" },
      ] as never,
    });
    for (const [category, label, amountHt] of [
      ["payroll", "Salaires fictifs", "5000"],
      ["energy", "Électricité fictive", mois === "2026-11" ? "160" : "100"],
      ["insurance", "Assurance fictive", mois === "2026-11" ? "50" : "80"],
    ] as const)
      await createExpense(A.ctx, {
        establishmentId,
        category,
        label,
        periodStart: `${mois}-01`,
        periodEnd: `${mois}-${fin}`,
        amountHt,
        vatRate: "0",
        dataStatus: "real_unvalidated",
      });
  }
  await db.insert(schema.bankAccounts).values({
    organizationId: o,
    establishmentId,
    name: "Compte courant",
    openingBalance: "10000",
    openingDate: "2026-12-01",
    createdBy: A.ctx.userId,
  });
  for (const [firstName, weeklyHours] of [
    ["Lina", "35"],
    ["Tom", "39"],
    ["Yanis", "39"],
  ] as const)
    await createEmployee(A.ctx, {
      establishmentId,
      firstName,
      birthName: "Fictif",
      team: "Salle",
      contract: { kind: "cdi", startDate: "2026-02-02", position: "Serveur", weeklyHours, hourlyRateGross: "13" },
    } as never);
  for (const [i, [covers, time, status]] of (
    [
      [2, "12:00", "confirmee"],
      [8, "20:00", "confirmee"],
      [4, "19:30", "annulee"],
    ] as const
  ).entries())
    await db.insert(schema.reservations).values({
      organizationId: o,
      establishmentId,
      day: "2026-12-23",
      time,
      startsAt: new Date(`2026-12-23T${time}:00+01:00`),
      endsAt: new Date("2026-12-23T23:00:00+01:00"),
      covers,
      name: `Table ${i}`,
      status,
      createdBy: A.ctx.userId,
    } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("ventes entre deux heures", () => {
  it.each([
    ["combien j'ai fait entre 12h et 14h le 22 décembre", "200,00 € HT de 12 h à 14 h, sur 1 300,00 € HT au total."],
    ["CA après 19h le 21 décembre", "100,00 € HT à partir de 19 h, sur 300,00 € HT au total."],
    ["ventes entre 22h et 2h le 22 décembre", "1 000,00 € HT de 22 h à 2 h, sur 1 300,00 € HT au total."],
    ["combien j'ai vendu après minuit le 22 décembre", "1 000,00 € HT après minuit, sur 1 300,00 € HT au total."],
    ["CA entre 15h et 18h le 22 décembre", "Aucune vente de 15 h à 18 h sur cette période."],
  ])("« %s »", async (q, attendu) => {
    const b = await un(q);
    expect(b.texte).toBe(attendu);
    expect(b.certitude).toBe("sure");
  });

  it("dit ce qui n'a pas d'heure, et n'écrit pas 0 € quand il ne sait pas", async () => {
    const b = await un("combien j'ai fait entre 19h et 21h hier");
    expect(b.texte).toBe(
      "100,00 € HT de 19 h à 21 h, parmi les ventes dont l'heure est connue, sur 1 300,00 € HT au total.",
    );
    expect(b.certitude).toBe("partielle");
    expect(plat(b.aSavoir!.join(" "))).toContain("200,00 € HT de ventes n'ont pas d'heure");
    const midi = await un("combien j'ai fait entre 12h et 14h hier");
    expect(midi.certitude).toBe("absente");
    expect(midi.texte).not.toContain("0,00 € HT de 12 h");
  });

  it("une heure entamée compte en entier, et la réponse le dit", async () => {
    const b = await un("CA de 12h à 12h30 le 22 décembre");
    expect(b.titre).toBe("Ventes de 12 h à 13 h");
    expect(b.aSavoir!.join(" ")).toContain("heures entières");
  });

  it("les horaires de l'équipe ne sont pas des ventes", async () => {
    expect((await un("qui travaille entre 12h et 14h")).sujet).toBe("equipe_jour");
  });
});

describe("jours de suite", () => {
  it("un jour fermé ne coupe pas la série", async () => {
    const b = await un("combien de jours d'affilée au dessus de 1000 €");
    expect(b.texte).toBe(
      "3 jours de suite au plus, du 05/11/2026 au 08/11/2026. En ce moment : 2 jours, depuis le mardi 22/12/2026.",
    );
    expect(b.cases).toEqual([
      ["05/11/2026", "08/11/2026", "3"],
      ["22/12/2026", "23/12/2026", "2"],
    ]);
  });
  it("aucun jour", async () => {
    expect((await un("jours consécutifs à plus de 5000 € en novembre")).texte).toBe(
      "Aucun jour de plus de 5 000,00 € HT sur cette période.",
    );
  });
});

describe("rapports et prix", () => {
  it("un produit par couvert", async () => {
    // Novembre : 29 jours ouverts, 5 tartes et 20 couverts par jour.
    expect((await un("combien de desserts par couvert en novembre")).texte).toBe(
      "Environ 25 pour 100 couverts : 145 vendus pour 580 couverts.",
    );
    expect((await un("combien de sushis par couvert en novembre")).certitude).toBe("absente");
  });

  it.each([
    ["si le saumon augmente de 10 % je perds combien", "150,00 € HT de plus à payer", "1 500,00 €"],
    ["si mes achats baissent de 5 %", "300,00 € HT de moins à payer", "6 000,00 €"],
    ["si l'électricité augmente de 20 %", "72,00 € HT de plus à payer", "360,00 €"],
    ["si les salaires augmentent de 2 %", "300,00 € HT de plus à payer", "15 000,00 €"],
    ["si le caviar augmente de 10 %", "Aucun achat « caviar »", ""],
  ])("« %s »", async (q, attendu, base) => {
    const b = await un(q);
    expect(b.texte).toContain(attendu);
    expect(b.texte).toContain(base);
    expect(b.certitude).not.toBe("sure");
  });

  it("une hausse du SMIC est annoncée comme un maximum", async () => {
    expect((await un("si le smic augmente de 2 %")).aSavoir!.join(" ")).toContain("C'est un maximum");
  });

  it("les jours de trésorerie d'avance", async () => {
    // 3 × (2 000 + 5 000) + 360 d'énergie + 210 d'assurance = 21 570 € sur 91 jours, soit 237,03 € par jour.
    const b = await un("combien de jours de trésorerie d'avance");
    expect(b.texte).toContain(
      "Environ 42 jours si plus aucune vente ne rentrait : 10 000,00 € en banque, pour 237,03 €",
    );
    expect((await un("combien de jours de trésorerie d'avance", B.ctx)).certitude).toBe("absente");
  });

  it("les charges qui montent, et celles qui baissent", async () => {
    expect((await un("quelles charges ont augmenté en novembre")).texte).toContain("60,00 € HT de plus");
    expect((await un("quelle charge a baissé en novembre")).texte).toContain("30,00 € HT de moins");
  });
});

describe("l'effectif et les contrats (CA15-17)", () => {
  it.each([
    ["effectif", "3 personnes dans votre équipe aujourd'hui."],
    ["effectif en salle", "3 personnes en salle dans votre équipe aujourd'hui."],
    ["qui est en CDI", "3 personnes en CDI dans votre équipe aujourd'hui."],
    ["mes extras", "Personne dans votre équipe n'a ce type de contrat."],
  ])("« %s »", async (q, attendu) => {
    const b = await un(q);
    expect(b.texte).toBe(attendu);
    expect(b.certitude).toBe("sure");
  });
  it("donne les noms, et dit que le mois demandé n'est pas compté", async () => {
    expect((await un("qui est en contrat 35h")).cases).toEqual([[expect.stringMatching(/^Lina/), "CDI", "35 h"]]);
    const b = await un("combien d'extras ce mois-ci");
    expect(b.certitude).toBe("partielle");
    expect(b.aSavoir!.join(" ")).toContain("Je compte l'équipe d'aujourd'hui");
  });
});

describe("équipe, réservations et vacances scolaires", () => {
  it.each([
    ["qui est en contrat 35h", "1 personne à 35 h par semaine au contrat"],
    ["combien de contrats 39h", "2 personnes à 39 h par semaine au contrat"],
    ["la plus grosse réservation d'hier", "La plus grosse : 8 couverts, le 23/12/2026 à 20:00."],
    ["combien de personnes ont annulé", "1 réservation annulée pour 4 couverts."],
    ["quels employés n'ont pas de fiche de paie", "Je ne sais pas qui a reçu sa fiche de paie"],
  ])("« %s »", async (q, attendu) => {
    expect((await un(q)).texte).toContain(attendu);
  });

  it("les vacances scolaires prennent leurs dates officielles", async () => {
    // Du 19 au 23 décembre : 5 jours à 300 €, et 1 000 € de plus les 22 et 23.
    const b = await un("combien j'ai fait pendant les vacances de noël");
    expect(b.sujet).toBe("ca");
    expect(b.texte).toContain("3 500,00 € HT");
    // Du 17 octobre au 1er novembre : 16 jours à 300 €.
    expect((await un("CA pendant les vacances de la toussaint")).texte).toContain("4 800,00 € HT");
    expect((await un("qui est en vacances à noël")).sujet).toBe("absences");
  });
});

describe("questions de direction (tour 21)", () => {
  // De septembre à novembre : 30 000 € de ventes, 6 000 € d'achats et 15 570 € de charges qui ne bougent pas.
  it.each([
    // (30 000 − 6 000) × 0,9 − 15 570 = 6 030 € sur trois mois.
    ["si je perds 10 % de CA je tiens combien de temps", "il resterait environ 2 010,00 € de résultat par mois"],
    // (30 000 − 6 000) × 0,5 − 15 570 = − 3 570 €, soit 1 190 € par mois : 10 000 € couvrent 8 mois.
    ["combien je tiens si mes ventes baissent de 50 %", "Vous perdriez environ 1 190,00 € par mois."],
    ["combien je tiens si mes ventes baissent de 50 %", "10 000,00 € en banque, vous tenez environ 8 mois."],
    ["quel produit me coûte le plus cher", "Farine : 4 500,00 € HT, sur 6 000,00 € HT d'achats détaillés."],
    ["charges hors salaires en novembre", "2 210,00 € HT de charges hors salaires."],
    ["est-ce que j'ai payé METRO", "Aucune facture à payer au nom de « metro » n'est connue."],
    ["est-ce que mon CA baisse depuis septembre", "HT en novembre 2026"],
    ["quel salarié coûte le plus cher", "Je ne donne pas la rémunération d'une seule personne"],
  ])("« %s »", async (q, attendu) => {
    expect((await un(q)).texte).toContain(attendu);
  });

  it("sans ventes ni charges connues, ne chiffre rien", async () => {
    const b = await un("si je perds 10 % de CA je tiens combien de temps", B.ctx);
    expect(b.certitude).toBe("absente");
    expect(b.texte).not.toContain("0,00 €");
    expect((await un("quel produit me coûte le plus cher", B.ctx)).certitude).toBe("absente");
  });

  it("ce qui se vend le soir, sans compter les ventes dont le service est inconnu", async () => {
    const [site] = await db
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, A.ctx.organizationId));
    expect((await un("qu'est-ce qui se vend le mieux le soir en novembre")).certitude).toBe("absente");
    for (const [name, startTime, endTime] of [
      ["Midi", "11:00", "15:00"],
      ["Soir", "18:00", "23:30"],
    ] as const)
      await db.insert(schema.salesServicePeriods).values({
        organizationId: A.ctx.organizationId,
        establishmentId: site!.id,
        name,
        startTime,
        endTime,
        createdBy: A.ctx.userId,
      });
    // Novembre : 29 soirs à 100 €, et trois privatisations de 1 000 € à 1 h du matin.
    const soir = await un("qu'est-ce qui se vend le mieux le soir en novembre");
    expect(soir.texte).toContain("En tête le soir : Tarte au citron, 2 900,00 € HT.");
    expect(soir.texte).toContain("3 000,00 € HT de ventes n'ont pas d'heure ou pas de nom de produit");
    // Quatre samedis en novembre, dont un fermé.
    expect((await un("ce qui se vend le mieux le samedi midi en novembre")).texte).toContain(
      "En tête le samedi midi : Plat du jour, 600,00 € HT",
    );
  });
});

describe("comparer deux périodes (C15-193, C15-194)", () => {
  // Octobre : 31 jours à 300 €, 7 180 € de charges. Novembre : 29 jours à 300 € et 3 000 € de plus, 7 210 € de charges.
  it("garde le sujet demandé, et dit l'écart dans la phrase", async () => {
    const r = await un("résultat de novembre par rapport à octobre");
    expect(r.titre).toBe("Résultat estimé");
    expect(r.texte).toContain("4 490,00 €");
    expect(r.texte).toContain("C'est +111,8 % par rapport à octobre 2026.");
    expect((await un("charges de novembre par rapport à octobre")).texte).toContain(
      "7 210,00 € de charges. C'est +0,4 % par rapport à octobre 2026.",
    );
    expect((await un("masse salariale de novembre par rapport à octobre")).texte).toContain(
      "C'est stable par rapport à octobre 2026.",
    );
  });
  it("« par rapport à l'an dernier » ne fait plus lire le résultat ou la marge comme des ventes", async () => {
    for (const [q, titre] of [
      ["résultat de novembre par rapport à l'an dernier", "Résultat estimé"],
      ["marge de novembre contre l'an dernier", "Marge brute"],
      ["je gagne plus que l'an dernier ?", "Résultat estimé"],
    ])
      expect((await un(q!)).titre, q).toBe(titre);
    // Rien n'est connu en 2025 : l'écart n'est pas inventé, et la réponse le dit.
    const r = await un("résultat de novembre par rapport à l'an dernier");
    expect(r.texte).not.toContain("par rapport");
    expect(r.aSavoir!.join(" ")).toContain("Je ne fais pas la comparaison demandée");
  });
  it("un sujet sans écart calculé répond pour chacune des deux périodes", async () => {
    const { blocs } = await repondre(A.ctx, "prime cost de novembre par rapport à octobre", vue, null, NOW);
    expect(blocs.map((b) => b.portee)).toEqual([
      expect.stringContaining("novembre 2026"),
      expect.stringContaining("octobre 2026"),
    ]);
  });
});

describe("classer les mois sur un poste (C15-202)", () => {
  it("classe les charges, une charge nommée ou les couverts, et non les ventes", async () => {
    const energie = await un("quel mois j'ai le plus dépensé en énergie");
    expect(energie.titre).toBe("Charge « énergie », mois par mois");
    expect(energie.texte).toContain("Le mois le plus haut : novembre 2026, 160,00 €.");
    expect((await un("quel mois j'ai eu le plus de charges")).texte).toContain(
      "Le mois le plus haut : novembre 2026, 7 210,00 €.",
    );
    // Octobre : 31 jours à 20 couverts. Novembre : 29 jours. Décembre n'est pas fini.
    expect((await un("quel mois on a eu le plus de couverts")).texte).toBe(
      "Le mois le plus haut : octobre 2026, 620 couverts. Le plus bas : novembre 2026, 580 couverts. Écart : 40 couverts.",
    );
  });
  it("sans deux mois connus, il ne classe rien", async () => {
    const b = await un("quel mois j'ai eu le plus de charges en 2024");
    expect(b.certitude).toBe("absente");
    expect(b.texte).toContain("je ne peux pas les classer");
  });
  it("« et l'an dernier ? » reprend le classement sur l'année d'avant", async () => {
    const a = await repondre(A.ctx, "quel mois j'ai le plus dépensé en énergie", vue, null, NOW);
    const b = await repondre(A.ctx, "et l'an dernier ?", vue, a.contexte, NOW);
    expect(b.blocs[0]!.portee).toContain("2025");
  });
});

describe("vendre assez pour gagner une somme (C15-203)", () => {
  // Novembre : 11 700 € de ventes, 2 000 € d'achats, 5 210 € de charges fixes, 580 couverts.
  it("ajoute au seuil ce qu'il faut vendre pour ce bénéfice", async () => {
    const b = await un("combien de couverts pour gagner 5000 euros");
    // (5 210 + 5 000) / (9 700 / 11 700) = 12 315,15 €, puis 12 315,15 x 580 / 11 700 = 610,5 couverts.
    expect(b.texte).toMatch(/environ 12 31[45],\d\d € HT de ventes dans le mois, soit 611 couverts, avec les charges/);
    expect(b.certitude).toBe("partielle");
  });
});

describe("deux sujets et limites dites (C15-204, C15-205)", () => {
  it("« résultat et trésorerie » répond aux deux", async () => {
    const { blocs } = await repondre(A.ctx, "résultat et trésorerie", vue, null, NOW);
    expect(blocs.map((b) => b.sujet)).toEqual(["resultat", "tresorerie"]);
  });
  it("dit ce qu'il ne sait pas au lieu de donner les couverts ou les prévisions", async () => {
    for (const [q, titre] of [
      ["combien de tables ont tourné hier", "Rotation des tables"],
      ["combien de temps restent les clients", "Rotation des tables"],
      ["prochain post prévu", "Publications prévues"],
      ["livraison refusée", "Livraisons refusées"],
      ["pertes de novembre", "Pertes et gaspillage"],
      ["quel abonnement je peux résilier", "Abonnements"],
      ["qui a la formation HACCP", "Formation à l'hygiène"],
    ])
      expect((await un(q!)).titre, q).toBe(titre);
  });
  it("« qui a annulé sa réservation » parle des clients, et « des groupes » des grandes tables", async () => {
    expect((await un("qui a annulé sa réservation")).titre).toBe("Réservations annulées");
    expect((await un("combien de groupes cette semaine")).titre).toBe("Tables de 8 couverts et plus");
  });
});

describe("un jour de la semaine en moyenne, et le calcul expliqué (C15-208 à C15-211)", () => {
  it("« à quelle heure on a le plus de monde le samedi » : tous les samedis récents", async () => {
    // Du 26 octobre au 20 décembre : 8 samedis, dont le 7 novembre fermé.
    const b = await un("à quelle heure on a le plus de monde le samedi");
    expect(b.titre).toBe("Ventes par heure le samedi");
    expect(b.texte).toBe("Le plus fort le samedi est « 12 h » : 200,00 € HT en moyenne, sur 7 jours.");
  });
  it("« combien coûte un lundi en personnel » : la part des salaires de ces jours", async () => {
    // 5 000 € sur les 30 jours de novembre, 5 lundis à 300 € de ventes.
    const b = await un("coût du personnel le lundi en novembre");
    expect(b.titre).toBe("Coût moyen du personnel le lundi");
    expect(b.texte).toMatch(/^Environ 166,6\d € en moyenne le lundi, sur 5 jours, soit 55,6 % du CA HT/);
    expect(b.certitude).toBe("partielle");
  });
  it("« comment tu calcules le résultat » donne la formule sans question d'avant", async () => {
    const b = await un("comment tu calcules le résultat de novembre");
    expect(b.titre).toBe("D'où vient ce chiffre : résultat estimé");
    expect(b.texte).toContain("charges d'exploitation");
    expect(b.texte + (b.points ?? []).join()).not.toContain("σ");
  });
  it("dit qu'il ne donne pas un nombre de personnes par couvert", async () => {
    expect((await un("combien de serveurs pour 100 couverts")).titre).toBe("Nombre de personnes pour un service");
  });
});

describe("suites sur une personne, départs et dates publiques (C15-212 à C15-215)", () => {
  it("« il est là demain ? » parle de la personne d'avant, et non d'un bonjour", async () => {
    const a = await repondre(A.ctx, "heures de Yanis ce mois-ci", vue, null, NOW);
    const b = await repondre(A.ctx, "il est là demain ?", vue, a.contexte, NOW);
    expect(b.blocs[0]!.titre).toContain("Yanis");
  });
  it("vacances scolaires, retraite, surface et salaires : la bonne réponse ou la limite", async () => {
    const v = await un("quand sont les vacances scolaires");
    expect(v.titre).toBe("Vacances scolaires");
    expect(v.texte).toMatch(
      /^Vacances de Noël : du 19\/12\/2026 au 03\/01\/2027\. Vacances d'hiver : zone C du 06\/02\/2027/,
    );
    for (const [q, titre] of [
      ["qui part à la retraite", "Départs à la retraite"],
      ["CA au m²", "Chiffre d'affaires au mètre carré"],
      ["qui est le salarié le plus cher", "Salaires par personne"],
    ])
      expect((await un(q!)).titre, q).toBe(titre);
    expect((await un("bonne journée")).texte).toBe("Bon service, à bientôt.");
  });
  it("« après impôt » garde le mois de la question d'avant", async () => {
    const a = await repondre(A.ctx, "résultat de novembre", vue, null, NOW);
    const b = await repondre(A.ctx, "après impôt", vue, a.contexte, NOW);
    expect(b.blocs[0]!.titre).toContain("après impôt");
    expect(b.blocs[0]!.portee).toContain("novembre 2026");
  });
});

describe("produits qui bougent, coûts par couvert et parts (C15-216 à C15-222)", () => {
  // Privatisation : 1 000 € les 5, 6 et 8 novembre, puis les 22 et 23 décembre ; rien en octobre.
  it("compare chaque produit à la période d'avant", async () => {
    const h = await un("produits en progression en novembre");
    expect(h.titre).toBe("Produits en hausse");
    // Octobre : 31 jours ; novembre : 29 jours ouverts. Seule la privatisation monte.
    expect(h.texte).toBe(
      "Privatisation : +3 000,00 € HT par rapport au mois d'avant (3 000,00 € contre 0,00 €). 1 produit en hausse en tout.",
    );
    const b = await un("quels desserts sont en baisse en novembre");
    // Tarte au citron : 29 x 100 € contre 31 x 100 €. Le plat du jour, en baisse aussi, n'est pas un dessert.
    expect(b.cases).toEqual([["Tarte au citron", "3 100,00 €", "2 900,00 €", "−200,00 €"]]);
  });
  it("nouveaux produits et produits arrêtés", async () => {
    expect((await un("nouveaux produits vendus en novembre")).texte).toContain("1 produit jamais vendu");
    const a = await un("quels produits ne se vendent plus en octobre");
    expect(a.titre).not.toBe("Prix d'un produit");
  });
  it("sans ventes d'avant, il ne compare pas", async () => {
    const b = await un("produits en progression en septembre");
    expect(b.certitude).toBe("absente");
  });
  it("le personnel par couvert n'est pas toutes les charges", async () => {
    // 5 000 € pour 580 couverts, puis 2 000 € d'achats, puis 210 € de charges fixes.
    expect((await un("combien coûte le personnel par couvert en novembre")).texte).toMatch(
      /^Un couvert vous coûte environ 8,62 € HT de personnel, pour 580 couverts\./,
    );
    expect((await un("combien coûte la nourriture par couvert en novembre")).texte).toMatch(
      /environ 3,45 € HT de marchandises/,
    );
    expect((await un("combien de charges fixes par couvert en novembre")).texte).toMatch(
      /environ 0,36 € HT de charges fixes/,
    );
    // 7 210 € sur 30 jours.
    expect((await un("charges par jour en novembre")).texte).toMatch(/^Environ 240,33 € HT par jour/);
  });
  it("les ventes qu'il faut pour une part de salaires", async () => {
    const b = await un("quel CA pour avoir 25 % de masse salariale en novembre");
    // 5 000 / 0,25 = 20 000 €, contre 11 700 € de ventes.
    expect(b.texte).toBe(
      "Il faudrait 20 000,00 € HT de ventes pour que vos 5 000,00 € de personnel pèsent 25 % du CA. Il en manque 8 300,00 €.",
    );
  });
  it("« et du second ? » garde le semestre", async () => {
    const a = await repondre(A.ctx, "CA du premier semestre", vue, null, NOW);
    const b = await repondre(A.ctx, "et du second ?", vue, a.contexte, NOW);
    expect(b.blocs[0]!.portee).toContain("1er juillet");
  });
});

describe("une question courte après une réponse, et ce qu'un poste change (C15-231 à C15-239)", () => {
  const suite = async (...qs: string[]) => {
    let avant: Contexte | null = null;
    for (const q of qs.slice(0, -1)) avant = (await repondre(A.ctx, q, vue, avant, NOW)).contexte;
    const b = (await repondre(A.ctx, qs.at(-1)!, vue, avant, NOW)).blocs[0]!;
    return { ...b, texte: plat(b.texte), titre: plat(b.titre), portee: plat(b.portee ?? "") };
  };
  it("le résultat sans un poste : 4 490 € de résultat, plus la charge remise", async () => {
    // 11 700 € de ventes moins 5 000 de paie, 2 000 de marchandises, 160 d'énergie et 50 d'assurance.
    const b = await un("résultat de novembre sans les salaires");
    expect(b.titre).toBe("Résultat hors salaires");
    expect(b.texte).toContain("9 490,00 € sans compter ce poste");
    expect((await un("résultat de novembre sans le loyer")).texte).toContain("Aucune charge « loyer » n'est connue");
    expect((await suite("résultat de novembre", "et si j'enlève l'assurance")).texte).toContain("4 540,00 € sans");
  });
  it("les charges sans un autre poste que les salaires", async () => {
    expect((await un("charges de novembre hors assurance")).texte).toContain("7 160,00 € HT de charges hors assurance");
    expect((await un("charges de novembre hors salaires")).texte).toContain("2 210,00 € HT de charges hors salaires");
  });
  it("le résultat sans les impôts est le bénéfice, et non l'impôt (CA15-24)", async () => {
    for (const q of ["résultat de novembre sans les impôts", "résultat de novembre avant impôts"]) {
      const b = await un(q);
      expect(b.titre, q).toBe("Bénéfice avant impôt estimé");
      expect(b.texte, q).toContain("Environ 4 490,00 € avant impôt");
    }
  });
  it.each([
    [
      "si je baisse mes charges de 10 % en novembre",
      "721,00 € HT de moins à payer",
      "vos charges ont coûté 7 210,00 €",
    ],
    ["si on coupe 10 % des dépenses en novembre", "721,00 € HT de moins à payer", "7 210,00 €"],
    ["si je réduis mes achats de 5 % je gagne combien", "300,00 € HT de moins à payer", "6 000,00 €"],
    ["bénéfice si je réduis le personnel de 10 %", "1 500,00 € HT de moins à payer", "15 000,00 €"],
  ])("« %s »", async (q, attendu, base) => {
    const b = await un(q);
    expect(b.texte).toContain(attendu);
    expect(b.texte).toContain(base);
  });
  it("garde la période et le sujet de la réponse d'avant", async () => {
    expect((await suite("meilleur jour de novembre", "et le pire")).titre).toBe("Journées les plus faibles");
    const marge = await suite("CA de novembre", "marge");
    expect([marge.sujet, marge.portee]).toEqual(["marge", expect.stringContaining("novembre 2026")]);
    expect((await suite("CA de novembre", "et par jour")).texte).toContain("403,45 € HT en moyenne par jour de vente");
    expect((await suite("combien de tartes vendues en novembre", "ça fait combien d'euros")).texte).toContain(
      "2 900,00 €",
    );
    expect((await suite("masse salariale de novembre", "si on baisse de 10 %")).texte).toContain(
      "500,00 € HT de moins",
    );
    expect((await suite("seuil de rentabilité en novembre", "en couverts")).texte).toContain(
      "couverts sur la période, à",
    );
  });
  it("classe les jours à venir d'après la prévision", async () => {
    const b = await un("quel jour sera le plus fort la semaine prochaine");
    expect(b.sujet).toBe("prevision_ca");
    expect((await suite("prévision de la semaine prochaine", "quel jour sera le plus fort")).texte).toBe(b.texte);
  });
  it("les vacances d'une saison", async () => {
    expect((await un("vacances scolaires de février")).texte).toMatch(/^Vacances d'hiver : /);
    expect((await un("vacances scolaires de février")).texte).not.toContain("printemps");
    // Après le CA, « et les vacances de Noël ? » demande les ventes de ces jours.
    expect((await suite("CA de novembre", "et pendant les vacances de la toussaint")).sujet).toBe("ca");
  });
});

describe("questions de gérant (C15-240 à C15-247)", () => {
  it("le résultat moyen d'un mois, avant le plus faible", async () => {
    // Septembre : 9 000 - 7 180. Octobre : 9 300 - 7 180. Novembre : 11 700 - 7 210. En tout 8 430 € sur 3 mois.
    const b = await un("combien je gagne par mois");
    expect(b.texte).toMatch(/^2 810,00 € par mois en moyenne, sur 3 mois finis\. /);
    // « Quel mois » cherche un mois, et non une moyenne.
    expect((await un("quel mois j'ai perdu de l'argent")).texte).not.toContain("en moyenne");
  });
  it.each([
    ["quel est mon jour le plus rentable", "resultat", "Résultat estimé, jour par jour de la semaine"],
    ["combien j'ai jeté cette semaine", "stock", "Pertes et gaspillage"],
    ["j'ai jeté combien de marchandises ce mois-ci", "stock", "Pertes et gaspillage"],
    ["combien de nouveaux salariés cette année", "equipe_jour", "Embauches"],
    ["combien on fait par serveur", "incompris", "Ventes par serveur"],
    ["si j'ouvre une heure de plus", "incompris", "Changer vos horaires"],
    ["quand dois-je faire l'inventaire", "definition", "Quand faire l'inventaire"],
    // Une durée se répond en mois de résultat, et non en ventes à faire (C15-2170).
    ["combien de temps pour amortir un four à 8000 euros", "resultat", "Résultat estimé, mois par mois"],
    ["combien de temps pour rembourser un prêt de 50000 euros", "incompris", "Emprunts"],
    ["que se passe-t-il si je perds 15 % de clients", "ca", "Simulation"],
    ["si j'embauche un serveur à 2500 euros par mois", "seuil", "Ventes pour financer 2 500,00 €"],
    ["si j'embauche un serveur à 2000 euros ça donne quoi", "seuil", "Ventes pour financer 2 000,00 €"],
    ["combien coûte un apprenti", "definition", "Embaucher un apprenti"],
    ["mon chiffre est-il meilleur que les autres restaurants", "incompris", "Comparer aux autres restaurants"],
    ["prépare-moi le mois de janvier", "prevision_ca", "Prévision du chiffre d'affaires"],
    ["est-ce que je dois payer double", "definition", "Jour férié travaillé"],
    ["est-ce que tout le monde est venu aujourd'hui", "retards", "Pointages manquants"],
    ["ca du mois de décembre", "ca", "Chiffre d'affaires"],
  ])("« %s »", async (q, sujet, titre) => {
    const b = await un(q);
    expect([b.sujet, b.titre]).toEqual([sujet, titre]);
  });
  it("le meilleur dessert est un produit, et non un service (CA15-26)", async () => {
    // 29 jours ouverts en novembre, 100 € de tarte par jour.
    const b = await un("quel est mon meilleur dessert en novembre");
    expect(b.titre).toBe("Ventes : dessert");
    expect(b.texte).toContain("2 900,00 € HT");
  });
  it("l'eau est dans la charge d'énergie", async () => {
    expect((await un("combien m'a coûté l'eau en novembre")).texte).toContain("160,00 €");
  });
});

describe("contre-audit du 25 décembre (CA15-27 à CA15-37)", () => {
  /** La dernière réponse d'une conversation. */
  const suite = async (q: string, puis: string) => {
    const a = await repondre(A.ctx, q, vue, null, NOW);
    const b = (await repondre(A.ctx, puis, vue, a.contexte, NOW)).blocs[0]!;
    return { ...b, texte: plat(b.texte) };
  };
  it("« 10 desserts de plus par jour » : une quantité, au prix moyen vendu, et non 10 €", async () => {
    // 5 tartes pour 100 € par jour : 20 € pièce.
    const b = await un("si je vends 10 tartes de plus par jour");
    expect(b.titre).toBe("Simulation");
    expect(b.texte).toBe(
      "10 « Tarte au citron » de plus par jour, c'est environ 200,00 € HT de ventes de plus par jour.",
    );
    expect((await un("si je vends 5 pizzas de plus par jour")).certitude).toBe("absente");
    expect((await un("si je vends 500 euros de plus par jour")).texte).toMatch(/^500,00 € HT de ventes de plus/);
  });
  it("le jour où un produit se vend le plus : sur 8 semaines, et non sur la semaine en cours", async () => {
    const b = await un("quel jour de la semaine je vends le plus de tarte");
    expect(b.portee).toContain("du 26 octobre au 20 décembre 2026");
  });
  it("les achats d'une famille, lus dans les charges ou dans les factures", async () => {
    const b = await un("combien j'ai acheté de boissons en octobre");
    expect(b.sujet).toBe("achats");
  });
  it("un soir daté garde son jour, et « la semaine d'avant » recule de sept jours", async () => {
    expect((await un("combien j'ai encaissé jeudi 17 au midi")).portee).toContain("jeudi 17 décembre 2026");
    expect((await suite("ca de samedi dernier", "et celui d'avant")).portee).toContain("samedi 12 décembre 2026");
    expect((await suite("combien j'ai fait hier", "et la semaine d'avant")).portee).not.toContain("16 décembre");
  });
  it("après les heures d'une personne, son salaire n'est pas dit, et le CA n'est pas donné à la place", async () => {
    expect((await suite("heures de lina en décembre", "et ça m'a coûté combien")).titre).toBe("Salaire d'une personne");
  });
  it("après un produit introuvable, le total des ventes n'est pas donné à la place", async () => {
    expect((await suite("ventes de tiramisu", "ça fait combien en euros")).titre).toBe("Ventes : tiramisu");
  });
  it.each([
    ["est-ce que je peux embaucher", "personnel", /^Je ne peux pas dire oui ou non sans le salaire/],
    [
      "est-ce que je peux me verser 3000 euros",
      "tresorerie",
      /^Je ne peux pas décider pour vous\. Avec 3 000,00 € de moins/,
    ],
    ["je peux acheter un four à 3 000 €", "tresorerie", /^Je ne peux pas décider pour vous\. Avec 3 000,00 € de moins/],
    ["quand serai-je à découvert", "tresorerie", /découvert prévu|passerait sous zéro/],
    ["combien coûte un client en novembre", "charges", /^Un couvert vous coûte environ/],
    ["combien de clients par serveur", "incompris", /^Je ne sais pas qui a servi quelle table/],
    ["est-ce qu'on ouvre le 31 décembre", "prevision_ca", /^Aucune fermeture n'est notée ce jour-là/],
    ["on est fermés quand", "prevision_ca", /^Aucune fermeture n'est notée sur cette période/],
    ["fermé le 31 décembre", "prevision_ca", /^Aucune fermeture n'est notée ce jour-là/],
    ["slt cbn g fai hier", "ca", /HT/],
  ])("« %s »", async (q, sujet, texte) => {
    const b = await un(q);
    expect(b.sujet).toBe(sujet);
    expect(b.texte).toMatch(texte);
  });
  it("une fermeture notée est dite, au lieu d'une prévision de 0 €", async () => {
    const o = A.ctx.organizationId;
    const [e] = await db
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, o));
    await db.insert(schema.haccpDaySettings).values({
      organizationId: o,
      establishmentId: e!.id,
      closures: [{ from: "2026-12-31", to: "2026-12-31", label: null }],
    });
    const b = await un("prévision du 31 décembre");
    expect(b.texte).toBe("Fermé le jeudi 31/12/2026 : aucune vente prévue.");
    expect((await un("fermé le 31 décembre")).texte).toBe(b.texte);
  });
});

describe("argent qui va sortir, part des clients, suites (C15-223 à C15-230)", () => {
  beforeAll(async () => {
    const [e] = await db
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, A.ctx.organizationId));
    const base = { establishmentId: e!.id, recurrence: "once" as const };
    await savePlanItem(A.ctx, null, {
      ...base,
      label: "Salaires",
      category: "salaires",
      direction: "out",
      amount: "5000",
      startDate: "2026-12-28",
    });
    await savePlanItem(A.ctx, null, {
      ...base,
      label: "Loyer",
      category: "loyer",
      direction: "out",
      amount: "1500",
      startDate: "2027-01-05",
    });
    await savePlanItem(A.ctx, null, {
      ...base,
      label: "Traiteur",
      category: "ventes_autres",
      direction: "in",
      amount: "900",
      startDate: "2026-12-29",
    });
  });
  it("ne compte que ce qui sort, dans la période demandée", async () => {
    const b = await un("combien d'argent sort la semaine prochaine");
    expect(b.titre).toBe("Sorties d'argent prévues");
    expect(b.texte).toBe("Environ 5 000,00 € à sortir, en 1 paiement.");
    const suite = await repondre(
      A.ctx,
      "et la semaine d'après",
      vue,
      (await repondre(A.ctx, "combien d'argent sort la semaine prochaine", vue, null, NOW)).contexte,
      NOW,
    );
    expect(plat(suite.blocs[0]!.texte)).toBe("Environ 1 500,00 € à sortir, en 1 paiement.");
    // « En janvier » : le mois à venir, et non janvier passé.
    expect((await un("dépenses prévues en janvier")).texte).toBe("Environ 1 500,00 € à sortir, en 1 paiement.");
    expect((await un("dépenses prévues dans 6 mois")).certitude).toBe("absente");
  });
  it("ce qui rentre, sans le confondre avec ce qui sort (C15-236)", async () => {
    const b = await un("qu'est-ce qui va rentrer en banque la semaine prochaine");
    expect(b.titre).toBe("Rentrées d'argent prévues");
    expect(b.texte).toBe("Environ 900,00 € à recevoir.");
    const sorties = (await repondre(A.ctx, "combien d'argent sort la semaine prochaine", vue, null, NOW)).contexte;
    const suite = async (q: string) => plat((await repondre(A.ctx, q, vue, sorties, NOW)).blocs[0]!.texte);
    expect(await suite("et qu'est-ce qui rentre")).toBe("Environ 900,00 € à recevoir.");
    expect(await suite("il me restera combien")).toContain("Solde prévu le 03/01/2027");
    expect((await un("rentrées d'argent prévues dans 6 mois")).certitude).toBe("absente");
  });
  it("rapporte les desserts aux couverts", async () => {
    // 29 jours x 5 parts de tarte, pour 29 jours x 20 couverts.
    expect((await un("combien de desserts pour 100 clients en novembre")).texte).toBe(
      "Environ 25 pour 100 couverts : 145 vendus pour 580 couverts.",
    );
    expect((await un("quelle part des clients prend un digestif en novembre")).certitude).toBe("absente");
  });
  it("les factures d'une enseigne inconnue ne sont pas celles des autres", async () => {
    expect((await un("factures de Metro")).texte).toContain("Je ne trouve pas de fournisseur « metro »");
  });
  it("après les ventes, « il reste combien » donne le résultat", async () => {
    const a = await repondre(A.ctx, "CA de novembre", vue, null, NOW);
    const b = await repondre(A.ctx, "et il reste combien ?", vue, a.contexte, NOW);
    expect(b.blocs[0]!.sujet).toBe("resultat");
    expect(b.blocs[0]!.portee).toContain("novembre 2026");
  });
  it("« pannes en cours » n'est pas le CA de la période en cours", async () => {
    expect((await un("pannes en cours")).sujet).toBe("pannes");
  });
  it("« quel jour j'ai le moins vendu » classe des jours, pas des produits (CA15-23)", async () => {
    for (const q of ["quel jour j'ai le moins vendu en novembre", "quel mois j'ai le moins vendu"]) {
      const { blocs } = await repondre(A.ctx, q, vue, null, NOW);
      expect(
        blocs.map((b) => b.sujet),
        q,
      ).toEqual(["ventes_detail"]);
    }
  });
  it("le meilleur ticket moyen est dit en premier, même avec moins de couverts (CA15-22)", async () => {
    const [c] = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(eq(schema.companies.organizationId, A.ctx.organizationId));
    const { id: bar } = await createEstablishment(A.ctx, { companyId: c!.id, name: "Bar Colette" });
    const o = A.ctx.organizationId;
    const [lot] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: o,
        establishmentId: bar,
        source: "csv",
        fileName: "bar.csv",
        fileSha256: "bar",
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-11-02",
        periodTo: "2026-11-02",
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    await db.insert(schema.salesEntries).values({
      organizationId: o,
      establishmentId: bar,
      batchId: lot!.id,
      businessDate: "2026-11-02",
      ticketRef: "B1",
      formatVersion: 2,
      soldTime: "19:00:00",
      product: "Planche",
      category: "Cuisine",
      quantity: "2",
      amountHt: "120.00",
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: "120.00",
      covers: 2,
      rowHash: "bar-1",
    });
    // Bar : 120 € pour 2 couverts. Café Martin : 8 700 € pour 580 couverts, soit 15 € ; les 3 000 € de
    // privatisations, à 0 couvert, n'y entrent pas (C19-307).
    expect((await un("quel restaurant a le meilleur ticket moyen en novembre")).texte).toMatch(
      /^Bar Colette a le meilleur ticket moyen : 60,00 € TTC, contre 15,00 € pour Café Martin\./,
    );
    expect((await un("quel restaurant reçoit le plus de monde en novembre")).texte).toMatch(
      /^Café Martin reçoit le plus/,
    );
  });
});
