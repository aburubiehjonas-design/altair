/** IA.LTAIR : 156 questions posées à neuf (audit 360°, tour 38, C15-313 à 322). Attendus posés à la main. */
import { DEJA_FAIT } from "@/lib/ialtair/deja-fait";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { Bloc, Reponse } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>;
const plat = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
/** Le premier bloc de la dernière question d'une conversation. */
const dire = async (...questions: string[]): Promise<Bloc> => {
  let r: Reponse | null = null;
  for (const q of questions) r = await repondre(A.ctx, q, vue, r?.contexte ?? null, NOW);
  const b = r!.blocs[0]!;
  return { ...b, texte: plat(b.texte), points: (b.points ?? []).map(plat) };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour38");
  const organizationId = A.ctx.organizationId;
  const companyId = (await createCompany(A.ctx, { legalName: "Tour38 SAS" })).id;
  const establishmentId = (await createEstablishment(A.ctx, { companyId, name: "Table Test" })).id;
  for (const firstName of ["Lou", "Alex"])
    await createEmployee(A.ctx, {
      establishmentId,
      team: "Cuisine",
      firstName,
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-03-02", position: "Commis", weeklyHours: "35", hourlyRateGross: "13" },
    });
  const [batch] = await db
    .insert(schema.salesImportBatches)
    .values({
      organizationId,
      establishmentId,
      source: "csv",
      fileName: "caisse.csv",
      fileSha256: "tour38",
      rowCount: 1,
      totalHt: "0",
      totalTtc: "0",
      periodFrom: "2026-11-10",
      periodTo: "2026-12-23",
      status: "completed",
      importedBy: A.ctx.userId,
    })
    .returning({ id: schema.salesImportBatches.id });
  // Vin : 100 € en novembre, 150 € en décembre. 19 couverts en décembre.
  await db.insert(schema.salesEntries).values(
    (
      [
        ["2026-11-10", "100.00", "20.00", "120.00", 10, "Vin rouge"],
        ["2026-12-15", "500.00", "50.00", "550.00", 9, "Entrecôte"],
        ["2026-12-16", "150.00", "30.00", "180.00", 10, "Vin rouge"],
      ] as const
    ).map(([businessDate, amountHt, vatAmount, amountTtc, covers, product], n) => ({
      organizationId,
      establishmentId,
      batchId: batch!.id,
      ticketRef: `T${n}`,
      rowHash: `tour38-${n}`,
      businessDate,
      quantity: "1",
      amountHt,
      vatRate: product === "Vin rouge" ? "20" : "10",
      vatAmount,
      amountTtc,
      covers,
      product,
    })),
  );
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 38 : questions de tous les jours", () => {
  it.each(["Quel jour de la semaine je fais le moins de chiffre ?", "Quel jour on fait le plus de monde ?"])(
    "le jour fort ou faible se lit sur plusieurs semaines (C15-313) : %s",
    async (q) => expect((await dire(q)).titre).toBe("Ventes par jour de la semaine"),
  );

  it("prix plus bas : les clients qu'il faut en plus (C15-314)", async () => {
    // 5 ÷ 95 = 5,3 % ; 19 couverts × 5,3 % = 1, arrondi au-dessus.
    for (const q of [
      "Si je baisse mes prix de 5 %, combien de clients en plus il me faut ?",
      "Avec 5 % de remise il me faut combien de clients en plus ?",
    ])
      expect((await dire(q)).points![0]).toBe(
        "Pour garder le même CA, il faudrait 5,3 % de clients en plus, soit 1 couvert de plus en 4 semaines.",
      );
  });

  it("le deuxième d'un classement est dit, et non le premier (C15-315)", async () => {
    expect((await dire("Quelles sont mes meilleures ventes ?", "et le deuxième ?")).texte).toMatch(/^N° 2 : Vin rouge/);
    expect((await dire("Quelles sont mes meilleures ventes ?", "et le cinquième ?")).texte).toMatch(
      /^Il n'y a pas de n° 5 : la liste n'en compte que 2\./,
    );
    expect((await dire("Le deuxième trimestre était meilleur ?")).texte).not.toMatch(/N° 2/);
  });

  it("les ventes d'un produit disent leur sens (C15-316)", async () => {
    expect((await dire("Mes ventes de vin ont baissé ?")).texte).toMatch(
      /^Ces ventes sont en hausse : \+50,0 % par rapport au mois d'avant\./,
    );
  });

  it("achats d'une famille : ses achats, et non les hausses de prix (C15-316)", async () => {
    for (const q of ["Mes achats de viande ont augmenté ?", "Je dépense plus en viande qu'avant ?"])
      expect((await dire(q)).titre).toBe("Achats « viande »");
  });

  it("ce qui reste sur un montant vendu : rien d'inventé sans charges (C15-317)", async () => {
    for (const q of ["Combien de bénéfice sur 1 000 € de ventes ?", "Sur 1 000 € il reste combien au patron ?"]) {
      const b = await dire(q);
      expect(plat(b.titre)).toBe("Ce qu'il reste sur 1 000,00 € de ventes");
      expect(b.certitude).not.toBe("sure");
    }
  });

  it.each([
    ["Combien de temps je garde les bulletins de paie ?", "Garder les papiers de l'équipe", /^5 ans/],
    ["Combien de temps je dois conserver les factures ?", "Garder les factures", /^10 ans/],
    ["Combien de temps garder les plannings ?", "Garder les heures de l'équipe", /^1 an au moins/],
    ["C'est quoi la période d'essai pour un cuisinier ?", "Durée de la période d'essai", /2 mois au plus/],
    ["J'ai le droit de filmer mes salariés ?", "Caméras et équipe", /un mois au plus/],
    ["Est-ce que je peux refuser un chien au restaurant ?", "Un chien au restaurant", /chien guide/],
    ["Un client part sans payer, je fais quoi ?", "Un client part sans payer", /filouterie/],
    ["Le pourboire est imposable ?", "Impôt sur les pourboires", /jusqu'en 2028/],
  ] as const)("la règle, et non un chiffre du restaurant (C15-318) : %s", async (q, titre, texte) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(texte);
  });

  it("un aliment à garder n'est pas un papier, une fin d'essai n'est pas une durée (C15-318)", async () => {
    expect((await dire("Combien de temps se garde une sauce ?")).titre).toBe("Conserver un produit");
    expect((await dire("Quelles périodes d'essai se terminent bientôt ?")).titre).toBe("Périodes d'essai");
  });

  it("une rupture conventionnelle n'est pas une rupture de stock (C15-319)", async () => {
    expect((await dire("Combien coûte une rupture conventionnelle ?")).titre).toBe("Fin de contrat");
  });

  it("des pistes quand on demande comment baisser un coût (C15-320)", async () => {
    for (const q of ["Comment je fais pour baisser mes charges de personnel ?", "Comment je baisse mon coût matière ?"])
      expect((await dire(q)).sujet).toBe("rentabilite");
  });

  it.each(["Combien de clients sont partis sans payer ?", "Combien de repas par service on fait en moyenne ?"])(
    "un mot non suivi est dit, la réponse n'est pas sûre (C15-321) : %s",
    async (q) => {
      const b = await dire(q);
      expect(b.texte).toMatch(/^Je n'ai pas su tenir compte de/);
      expect(b.certitude).toBe("partielle");
    },
  );

  it("le refus de donner une paie vaut aussi pour la personne suivante (CA15-54)", async () => {
    const attendu = "Salaire d'une personne";
    expect((await dire("Combien coûte Lou ?", "et Alex ?")).titre).toBe(attendu);
    expect((await dire("Salaire de Lou", "et celui d'Alex ?")).titre).toBe(attendu);
  });

  it.each([
    "Est-ce que Kevin travaille lundi ?",
    "Kevin est en retard ?",
    "Quand Kevin est en repos ?",
    "Est-ce que Martin travaille demain ?",
  ])("un prénom absent de l'équipe est dit (CA15-56) : %s", async (q) =>
    expect((await dire(q)).texte).toMatch(/^Je ne trouve personne du nom de « (?:Kevin|Martin) »/),
  );
  it("un prénom de l'équipe et un mot courant ne sont pas des inconnus (CA15-56)", async () => {
    for (const q of ["Est-ce que Lou travaille lundi ?", "Cuisine travaille demain ?", "Qui travaille lundi ?"])
      expect((await dire(q)).titre).not.toBe("Personne introuvable");
  });

  it.each([
    ["Est-ce que je suis dans les clous pour décembre ?", "objectif"],
    ["Quel pourcentage de mes ventes c'est du vin ?", "ca"],
    ["Il faut répondre à quels avis ?", "avis"],
    ["Je paie trop d'impôts ?", "resultat"],
    ["Un paiement qui n'est pas normal ?", "anomalies"],
    ["Quel poste de dépense a explosé ?", "charges"],
    ["Un temps plein de plus ça passe ?", "personnel"],
  ] as const)("une tournure de tous les jours a sa réponse (C15-325) : %s", async (q, sujet) => {
    expect((await dire(q)).sujet).toBe(sujet);
  });

  it.each([
    ["Un serveur peut faire 12 heures dans la journée ?", "Durée maximale par jour"],
    ["Combien d'heures par jour maximum ?", "Durée maximale par jour"],
    ["Combien d'heures par semaine maximum ?", "Durée maximale par semaine"],
    ["J'embauche un étudiant, combien d'heures max ?", "Heures d'un étudiant"],
    ["Que faire si la livraison arrive chaude ?", "Livraison trop chaude"],
    ["Le poulet doit cuire à combien ?", "Température de cuisson"],
    ["Rappelle-moi de payer le loyer", "Je ne crée pas de rappel"],
    ["Tu peux envoyer le planning à l'équipe ?", "Je ne fais aucune action à votre place"],
    ["Le resto d'à côté fait combien ?", "Comparer aux autres restaurants"],
    ["Quels documents manquent dans les dossiers salariés ?", "Dossiers des salariés"],
    ["Est-ce que mon expert-comptable a tout ?", "Comptabilité à jour"],
  ] as const)("une règle ou une limite, et non un autre sujet (C15-326) : %s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });

  it("un fait passé se lit derrière, une question à venir devant (C15-327)", async () => {
    const [passe, avenir] = [await dire("Qui a travaillé samedi ?"), await dire("Qui travaille samedi ?")];
    expect(passe.portee).not.toBe(avenir.portee);
    expect(DEJA_FAIT.test("qui a travaille dimanche")).toBe(true);
    expect(DEJA_FAIT.test("camille a ete malade combien de jours")).toBe(true);
    expect(DEJA_FAIT.test("qui travaille dimanche")).toBe(false);
  });

  it("« la deuxième ? » après une semaine du mois change de semaine (C15-328)", async () => {
    const b = await dire("Le CA de la première semaine de décembre", "la deuxième ?");
    expect(b.portee).toMatch(/du 8 au 14 décembre/);
  });

  it("des mots non suivis sont dits : fêtes, étiquettes (C15-329)", async () => {
    for (const q of ["Les fêtes ont rapporté combien l'an dernier ?", "Les étiquettes sont à jour ?"])
      expect((await dire(q)).certitude).not.toBe("sure");
  });

  it.each([
    ["Le poisson est arrivé à 5 degrés", "Température d'un produit", /trop chaud.*Refusez/],
    ["Un steak est arrivé à 9 degrés je fais quoi", "Température d'un produit", /trop chaud/],
    ["Le poulet est arrivé à 3 degrés", "Température d'un produit", /dans la limite/],
    ["Les surgelés sont arrivés à -10", "Température d'un produit", /−10 °C, c'est trop chaud/],
    ["Le congélateur est à -20 degrés", "Température d'un appareil", /dans la limite/],
    ["Un client a été malade", "Un client a été malade", /agence régionale de santé/],
    ["Un client dit qu'il a vomi après avoir mangé chez nous", "Un client a été malade", /Notez la date/],
    ["L'inspecteur arrive", "Lors d'un contrôle d'hygiène", /plan de maîtrise sanitaire/],
    ["À quelle température je garde le riz chaud ?", "Température à respecter", /63 °C au moins/],
    ["Combien de bouteilles pour 40 personnes à deux verres ?", "Bouteilles à prévoir", /^14 bouteilles/],
    ["Un client est allergique, je fais quoi ?", "Un client allergique", /liste écrite/],
  ] as const)("un fait annoncé sans « que faire » suffit (CA15-57, CA15-58) : %s", async (q, titre, texte) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(texte);
  });

  it("un salarié malade reste une absence, un relevé demandé reste un relevé (CA15-57)", async () => {
    for (const q of ["Un serveur a été malade", "Qui a été malade ?", "Combien de clients malades ?"])
      expect((await dire(q)).titre).not.toBe("Un client a été malade");
    expect((await dire("Est-ce que le frigo est à 4 degrés ?")).titre).not.toBe("Température d'un appareil");
    expect((await dire("L'inspecteur du travail arrive")).titre).not.toBe("Lors d'un contrôle d'hygiène");
  });

  // Les phrases citées dans les Nouveautés, mot pour mot : chacune donne la réponse annoncée (CA15-57).
  it.each([
    ["40 burgers par jour à 15 €", "Ventes prévues"],
    ["un loyer à 12 % ?", "12 % pour le loyer"],
    ["Je paie 12 % de loyer", "12 % pour le loyer"],
    ["C'est normal 38 % de masse salariale ?", "38 % pour le personnel"],
    ["Pourquoi mon chiffre baisse ?", "Chiffre d'affaires"],
    ["Une bouteille à 8 € vendue au verre", "Prix au verre"],
    ["35 heures à 13,50 € par mois", "Salaire du mois"],
    ["Que faire si un frigo est à 8 degrés ?", "Température d'un appareil"],
    ["un client a été malade", "Un client a été malade"],
    ["l'inspecteur arrive", "Lors d'un contrôle d'hygiène"],
    ["L'inspecteur du travail arrive", "Contrôle du travail"],
  ] as const)("une phrase des Nouveautés tient sa promesse : %s", async (q, titre) =>
    expect((await dire(q)).titre).toBe(titre),
  );
});
