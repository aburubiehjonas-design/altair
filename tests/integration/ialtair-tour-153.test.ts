/** IA.LTAIR : questions neuves des tours 153, 154 et 155. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { embaucheDemandee } from "@/lib/ialtair/embauche";
import type { Contexte } from "@/lib/ialtair/reponse";
import { servicesDesJours } from "@/lib/ialtair/services-des-jours";
import { relireSuite } from "@/lib/ialtair/suites";
import { reposer } from "@/lib/ialtair/tournures";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { addDaysIso } from "@/lib/reports/period";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { saveServicePeriod } from "@/lib/services/finance/sales-settings";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
let V: typeof T;
const demander = async (qui: typeof T, ...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(qui.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const poser = (...questions: string[]) => demander(T, ...questions);
const titre = async (...questions: string[]) => (await poser(...questions))[0]!.titre;

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-153");
  V = await makeTenant("ialtair-153-ventes");
  const organizationId = V.ctx.organizationId;
  const companyId = (await createCompany(V.ctx, { legalName: "Tour SAS" })).id;
  const establishmentId = (await createEstablishment(V.ctx, { companyId, name: "Table Test" })).id;
  await saveServicePeriod(V.ctx, establishmentId, { name: "Midi", start: "11:00", end: "16:00" });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "tour-153",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-01-02",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: V.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Un service du midi par jour, 100 € et 20 couverts ; 10 le jeudi, 30 le vendredi, fermé le dimanche. 1 000 € en janvier.
  const jours: [string, string, number][] = [["2026-01-15", "1000.00", 20]];
  for (let j = "2026-10-26"; j <= "2026-12-23"; j = addDaysIso(j, 1)) {
    const rang = new Date(`${j}T12:00:00Z`).getUTCDay();
    if (rang) jours.push([j, "100.00", rang === 4 ? 10 : rang === 5 ? 30 : 20]);
  }
  await db.insert(schema.salesEntries).values(
    jours.map(([businessDate, amountHt, covers]) => ({
      organizationId,
      establishmentId,
      batchId: batch!.id,
      businessDate,
      ticketRef: `T${businessDate}`,
      formatVersion: 2,
      soldTime: "12:30:00",
      product: "Plat du jour",
      category: "Cuisine",
      quantity: "1",
      amountHt,
      vatRate: "0.1000",
      vatAmount: "0.00",
      amountTtc: amountHt,
      covers,
      rowHash: `tour-153-${businessDate}`,
    })),
  );
  // 25 jours de vente en novembre, donc 2 500 € : un loyer de 200 € pèse 8 %, un de 500 € en décembre bien plus de 10 %.
  for (const [mois, fin, amountHt] of [
    ["2026-11", "30", "200"],
    ["2026-10", "31", "500"],
  ] as const)
    await createExpense(V.ctx, {
      establishmentId,
      category: "rent",
      label: "Loyer fictif",
      periodStart: `${mois}-01`,
      periodEnd: `${mois}-${fin}`,
      amountHt,
      vatRate: "0",
      dataStatus: "real_unvalidated",
    } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR, tours 153 à 155 : une règle répond à la question posée", () => {
  it.each([
    ["Mon fournisseur a augmenté ses prix, je fais quoi ?", "Un fournisseur augmente ses prix"],
    ["Quel est mon coût matière idéal ?", "Le repère du coût matière"],
    ["Un livreur attend, je vérifie quoi ?", "Vérifier une livraison"],
    ["Que vérifier à la réception d'une livraison ?", "Vérifier une livraison"],
    ["Un livreur attend", "Un livreur qui attend"],
    ["Un salarié se plaint d'un collègue", "Un salarié se plaint d'un collègue"],
    ["Je peux licencier pour des retards ?", "Se séparer d'un salarié souvent en retard"],
    ["Combien d'eau on doit donner aux clients gratuitement ?", "L'eau gratuite"],
    ["La carafe d'eau est gratuite ?", "L'eau gratuite"],
    ["Mon serveur a fait tomber un plateau, je peux le lui retenir ?", "Casse ou perte par un salarié"],
    ["Est-ce que je peux afficher les prix sans la TVA ?", "Afficher les prix avec la TVA"],
    ["Quel est le meilleur moment pour faire l'inventaire ?", "Quand faire l'inventaire"],
    ["Faut-il un menu pour enfants ?", "Un menu pour enfants"],
    ["Je peux mettre des tables sur le trottoir ?", "Installer une terrasse"],
    ["Le contrôleur demande les fiches de paie", "Contrôle du travail"],
    ["Que faire à la fermeture le soir ?", "Avant de fermer le soir"],
    ["Je veux vendre du CBD", "Vendre du CBD"],
    ["Un salarié veut travailler le dimanche en plus", "Un salarié veut travailler le dimanche"],
    ["Refuser les gros billets", "Un paiement en espèces à refuser ou non"],
  ])("%s", async (question, attendu) => {
    expect(await titre(question)).toBe(attendu);
  });

  it.each(["Je suis fatigué, j'en peux plus", "Je craque", "J'ai envie de tout arrêter"])(
    "%s : une réponse humaine, avec le 3114",
    async (question) => {
      const [b] = await poser(question);
      expect(b!.titre).toBe("Quand c'est trop");
      expect(b!.texte).toMatch(/3114/);
    },
  );
});

describe("IA.LTAIR, tours 153 à 155 : la suite garde le sujet", () => {
  it.each([
    [["Mon commis arrive toujours en retard", "je peux le virer ?"], "Se séparer d'un salarié souvent en retard"],
    [
      ["Un cuisinier vient de démissionner", "je peux le garder plus longtemps ?"],
      "Garder un salarié après son préavis",
    ],
    [["Une cliente est tombée dans l'escalier", "c'est ma responsabilité ?"], "Un client qui se blesse chez vous"],
    [["Un livreur attend, je vérifie quoi ?", "il manque deux cartons"], "Il manque des produits dans une livraison"],
    [["On m'a volé la recette hier soir", "je déclare à qui ?"], "Déclarer un vol"],
    [["Je peux garder les pourboires ?", "et par carte ?"], "Partager les pourboires"],
    [["Je peux refuser un chèque ?", "et un billet de 200 ?"], "Un paiement en espèces à refuser ou non"],
    [["Un client dit qu'il a trouvé un cheveu", "je le rembourse ?"], "Rembourser un client"],
    [["Je dois faire quoi avant d'ouvrir le matin ?", "et le soir en fermant ?"], "Avant de fermer le soir"],
  ])("%j", async (questions, attendu) => {
    expect(await titre(...questions)).toBe(attendu);
  });

  it("la TVA du vin à emporter reste à 20 %, celle d'un plat à 10 %", async () => {
    expect((await poser("La TVA sur le vin c'est combien ?", "et à emporter ?"))[0]!.texte).toMatch(
      /alcoolisées : 20 %/,
    );
    expect((await poser("La TVA sur les plats c'est combien ?", "et à emporter ?"))[0]!.texte).toMatch(/10 %/);
  });

  it("le prix d'un plat part du coût écrit ensuite", async () => {
    const [b] = await poser("Comment je calcule le prix d'un plat ?", "avec un coût de 6 euros");
    expect(b!.texte).toMatch(/20,00\s€ HT, soit 22,00\s€ TTC/);
  });

  it("un tartare de thon et de bœuf donne les précautions des deux", async () => {
    const [b] = await poser("tartare de thon et de bœuf", "quelles précautions ?");
    expect(b!.texte).toMatch(/Bœuf.*Poisson/s);
    expect((await poser("tartare de thon", "quelles précautions ?"))[0]!.texte).not.toMatch(/bœuf/i);
    expect((await poser("tartare de bœuf", "quelles précautions ?"))[0]!.texte).toMatch(/bœuf/i);
  });
});

describe("IA.LTAIR, tour 153 : le coût d'un temps partiel", () => {
  it("la moitié de la durée légale, au SMIC", async () => {
    const plein = (await poser("Combien me coûte un salarié au SMIC ?"))[0]!;
    const demi = (await poser("Combien me coûte un salarié au SMIC ?", "et à mi-temps ?"))[0]!;
    expect(plein.texte).toMatch(/1\s897,35\s€ brut par mois au SMIC, pour 35 h/);
    expect(demi.texte).toMatch(/948,68\s€ brut par mois au SMIC, pour 17 h 30/);
    expect(demi.points!.join(" ")).toMatch(/24 h par semaine/);
  });

  it("les heures écrites ensuite, et non la durée maximale", async () => {
    const [b] = await poser("Combien me coûte un salarié au SMIC ?", "et à 20 heures par semaine ?");
    expect(b!.texte).toMatch(/1\s084,20\s€ brut par mois au SMIC, pour 20 h/);
  });

  it.each([
    ["combien coute un commis au smic a 17 h 30", "17.5"],
    ["combien coute un serveur au smic a mi temps", "17.5"],
    ["combien coute un serveur au smic a 24 h", "24"],
    ["combien coute un serveur au smic", "35"],
  ])("%s", (question, heures) => {
    expect(String(embaucheDemandee(question)!.heures)).toBe(heures);
  });
});

describe("IA.LTAIR, tours 153 à 155 : le froid et l'huile", () => {
  it("un frigo à poisson : 2 °C au plus, puis 5 °C est trop chaud", async () => {
    expect((await poser("Quelle est la température d'un frigo à poisson ?"))[0]!.texte).toMatch(/2 °C au plus/);
    expect(
      (await poser("Quelle est la température d'un frigo à poisson ?", "et si c'est 5 degrés ?"))[0]!.texte,
    ).toMatch(/trop chaud/);
  });

  it("une durée longue dite : jeter, sans condition", async () => {
    const court = (await poser("Le frigo affiche 9 degrés"))[0]!.texte;
    expect(court).toMatch(/si vous ne savez pas depuis combien de temps/);
    expect((await poser("le frigo est à 9 degrés depuis 4 heures"))[0]!.texte).toMatch(
      /Après plusieurs heures au-dessus, jetez/,
    );
    const suite = (await poser("Le frigo affiche 9 degrés", "depuis ce matin"))[0]!;
    expect(suite.titre).toBe("Que jeter après un frigo trop chaud");
    expect(suite.texte).toMatch(/depuis plusieurs heures.*jetez/);
  });
});

describe("IA.LTAIR, tours 153 à 155 : la question relue", () => {
  it.each([
    ["mon meilleur vendeur de la semaine c est quoi", "le produit le plus vendu de la semaine"],
    ["mes meilleurs produits du mois", "le produit le plus vendu du mois"],
    ["les boissons les plus vendues", "quelle boisson se vend le mieux"],
    ["meilleure boisson de la semaine", "quelle boisson se vend le mieux de la semaine"],
    ["quelle boisson je vends le plus", "quelle boisson se vend le mieux"],
    [
      "mes ventes de la semaine derniere contre l annee derniere",
      "mes ventes de la semaine derniere par rapport a la meme semaine l an dernier",
    ],
    ["mon plus gros mois de l annee", "mon meilleur mois de l annee"],
    ["c est le moment d embaucher", "est ce que je peux embaucher"],
  ])("%s", (question, attendu) => {
    expect(reposer(question)).toBe(attendu);
  });

  it("« le midi, quel jour ? » compare les sept jours, sans toucher à une date", () => {
    for (const q of [
      "jour le plus calme le midi",
      "quel est mon meilleur jour le soir",
      "quel jour marche le mieux le midi",
    ])
      expect(servicesDesJours(q, false)?.jours).toHaveLength(7);
    expect(servicesDesJours("ca du midi hier", false)).toBeNull();
    expect(servicesDesJours("quel jour marche le mieux", false)).toBeNull();
  });
});

describe("IA.LTAIR, tours 153 à 155 : les chiffres du restaurant", () => {
  it("le jour le plus calme du midi, sans le jour fermé", async () => {
    const [b] = await demander(V, "Quel jour je fais le moins de couverts ?", "et le midi ?");
    expect(b!.titre).toBe("Le midi, jour par jour");
    expect(b!.texte).toMatch(
      /^Le jeudi midi fait le moins : 10 couverts en moyenne, contre 30 couverts le vendredi midi/,
    );
    const [haut] = await demander(V, "quel jour j'ai le plus de couverts le midi ?");
    expect(haut!.texte).toMatch(/^Le vendredi midi fait le plus : 30 couverts/);
  });

  it("un loyer jugé : le verdict d'abord", async () => {
    const [bas] = await demander(V, "Mon loyer représente combien de mon chiffre ?", "c'est trop ?");
    expect(bas!.texte).toMatch(/^Il ne dépasse pas le repère courant, de 6 % à 10 % du CA HT\./);
    const [haut] = await demander(V, "Mon loyer est trop cher en octobre ?");
    expect(haut!.texte).toMatch(/Il pèse plus que le repère courant/);
    const [simple] = await demander(V, "Mon loyer représente combien de mon chiffre ?");
    expect(simple!.texte).not.toMatch(/repère courant/);
  });

  it("un objectif à choisir : le même mois un an avant, sans le fixer", async () => {
    const [b] = await demander(V, "Mon objectif de janvier devrait être de combien ?");
    expect(b!.certitude).toBe("partielle");
    expect(b!.texte).toMatch(/Aucun objectif.*1\s000,00\s€ HT.*1\s050,00\s€ HT.*C'est à vous de le fixer/);
    expect((await demander(V, "Objectif de janvier"))[0]!.texte).not.toMatch(/partez de/);
  });

  it("quand changer l'huile : la règle, avant ce qui est noté", async () => {
    const [b] = await demander(V, "Je dois changer l'huile de friteuse quand ?");
    expect(b!.texte).toMatch(/^Dès que les composés polaires dépassent 25 %/);
    // Une date passée demandée : ce qui est noté, et non la règle.
    expect((await demander(V, "Quand a-t-on changé l'huile de la friteuse ?"))[0]!.texte).not.toMatch(/^Dès que/);
  });

  it("ce qui reste par couvert, une fois tout payé", () => {
    const suite = (derniere: string) =>
      relireSuite("une fois tout paye", {
        sujets: ["couverts"],
        question: "couverts",
        derniere,
        quand: "novembre",
        produit: null,
      });
    expect(suite("combien me rapporte un couvert")).toBe("combien il me reste par couvert novembre");
    expect(suite("mes couverts")).toBeNull();
  });
});
