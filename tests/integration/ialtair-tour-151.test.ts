/** IA.LTAIR : questions neuves des tours 151 et 152. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(...questions))[0]!;

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string | null, number | null, string])[],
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
      rowHash: `tour151-${nom}-${n}`,
    })),
  );
  return establishmentId;
}

/** Un midi et un soir chaque jour depuis janvier 2025 ; le samedi est plus fort, février plus faible, juin plus fort. */
const ventes = Array.from({ length: 722 }, (_, n) => addDaysIso("2025-01-01", n))
  .filter((d) => d !== "2026-11-09")
  .flatMap((d) => {
    const samedi = new Date(`${d}T12:00:00Z`).getUTCDay() === 6;
    const mois = d.slice(5, 7);
    const midi = d === "2026-12-12" ? "900.00" : mois === "02" ? "50.00" : mois === "06" ? "150.00" : "100.00";
    return [
      [d, midi, "Midi", 4, "Formule midi"] as const,
      [d, samedi ? "300.00" : "200.00", "Soir", samedi ? 8 : 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", 0, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour151");
  const establishmentId = await adresse(T, "Bistrot Essai", ventes);
  const personne = async (firstName: string, jours: readonly string[], timeMeasure?: "jours") => {
    const { id } = await createEmployee(T.ctx, {
      establishmentId,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
        ...(timeMeasure ? { timeMeasure } : {}),
      },
    });
    for (const date of jours)
      await createShift(T.ctx, { establishmentId, employeeId: id, date, startTime: "10:00", endTime: "18:00" });
  };
  await personne("Nadia", ["2026-12-14", "2026-12-15", "2026-12-21", "2026-12-22"]);
  await personne("Oscar", ["2026-12-15", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26"]);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 151", () => {
  it.each([
    [["Je peux payer mes salariés en retard ?"], /Payer les salaires en retard/],
    [["Le salaire du mois en retard, c'est grave ?"], /Payer les salaires en retard/],
    [["Je veux embaucher en CDD pour l'été"], /Embaucher pour la saison/],
    [["Je veux embaucher en CDD pour l'été", "je peux le renouveler ?"], /Renouveler un CDD/],
    [["Mon plongeur ne répond plus au téléphone"], /absent sans nouvelles/],
    [["Mon plongeur ne répond plus au téléphone", "ça fait trois jours"], /absent sans nouvelles/],
    [["Le chef commande trop"], /commandes trop grosses/],
    [["On me demande mon numéro de TVA"], /numéro de TVA/],
    [["On manque de couverts pour ce soir"], /vaisselle/],
    [["Est-ce que je dois faire un inventaire le 31 décembre ?"], /Quand faire l'inventaire/],
    [["Mes salariés veulent une prime de Noël", "c'est obligatoire ?"], /prime de fin d'année/],
    [["Mes salariés veulent une prime de Noël", "combien ça me coûterait 200 € chacun ?"], /Coût d'une prime/],
    [["Il y a une coupure de courant", "les frigos tiennent combien de temps ?"], /Coupure de courant/],
    [["Un salarié s'est coupé", "il retourne au travail ?"], /reprise après un arrêt/],
    [["Le contrôle est passé et c'est mauvais"], /mauvais contrôle d'hygiène/],
    [["Le contrôle est passé et c'est mauvais", "je risque quoi ?"], /Après un contrôle d'hygiène/],
    [["Je dois former mes salariés à l'hygiène ?", "tous ?"], /formation à l'hygiène/],
    [["Un client veut une facture d'il y a six mois"], /note ou une facture/],
  ])("%j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toMatch(titre);
  });

  it("raconte la pire et la meilleure journée d'un mois", async () => {
    const [pire] = await poser("Quelle a été ma pire journée en décembre ?", "qu'est-ce qui s'est passé ?");
    expect(pire).toMatchObject({ sujet: "compte_rendu" });
    expect(pire!.texte).toMatch(/^Votre journée la plus faible : \S+ \d\d\/12\/2026\. .*320,00\s€ HT/);
    const [bon] = await poser("Quelle est ma meilleure journée en décembre ?", "raconte");
    expect(bon!.texte).toMatch(/^Votre meilleure journée : samedi 12\/12\/2026\..*1\s220,00\s€/);
  });

  it("ne raconte pas un jour précis quand la question compare les jours de la semaine", async () => {
    expect((await dire("Quel est mon pire jour ?", "pourquoi ?")).sujet).toBe("ventes_detail");
  });

  it("garde le nombre demandé pour les derniers", async () => {
    const b = await dire("Donne-moi le top 2 des plats", "et les 2 derniers");
    expect(b.texte).toMatch(/Dans l'ordre : Café .* et Formule midi/);
  });

  it("compte les heures supplémentaires de l'équipe, et non la masse salariale", async () => {
    expect((await dire("Est-ce que l'équipe a fait trop d'heures ce mois-ci ?")).titre).toBe("Heures supplémentaires");
    expect((await dire("Combien d'heures sup a fait l'équipe ?", "qui en a fait le plus ?")).titre).toBe(
      "Heures supplémentaires",
    );
  });

  it("cherche la semaine la plus faible du mois où l'on veut fermer", async () => {
    const b = await dire("Je veux fermer une semaine en février", "quand ça coûte le moins ?");
    expect(b.texte).toMatch(/semaine la plus faible : du \d\d\/02\/2026/);
  });

  it("lit la marge d'un produit, et non le résultat", async () => {
    expect((await dire("Je fais combien de bénéfice sur un café ?")).titre).toMatch(/café/);
    expect((await dire("Je fais combien de bénéfice sur le mois ?")).titre).toMatch(/Résultat/);
  });

  it("lit l'argent disponible, le stock d'un produit et le dimanche", async () => {
    expect((await dire("Combien il me reste en caisse ?")).titre).toMatch(/Trésorerie/);
    expect((await dire("Le stock de farine est à combien ?", "j'en commande ?")).titre).toMatch(/Stock/);
    expect((await dire("C'est rentable d'ouvrir à midi ?", "et le dimanche ?")).texte).toMatch(/^Le dimanche, /);
  });

  it("garde le budget d'achats", async () => {
    expect((await dire("Il me reste combien sur mon budget achats ?")).sujet).toBe("achats");
  });

  it("dit d'un manque de couverts sur le mois que ce sont des clients", async () => {
    expect((await dire("On manque de couverts ce mois-ci")).titre).toMatch(/Couverts/);
  });
});

describe("tour 152", () => {
  it.each([
    [["Un salarié refuse de travailler le 1er janvier"], /jour férié/],
    [["Un salarié refuse de travailler le 1er janvier", "je peux l'obliger ?"], /jour férié/],
    [["On m'a livré des huîtres, je les garde comment ?"], /huîtres vivantes/],
    [["On m'a livré des huîtres, je les garde comment ?", "combien de jours ?"], /huîtres vivantes/],
    [["J'ai une table de 20 samedi, je m'organise comment ?", "il faut un acompte ?"], /acompte à un groupe/],
    [["Est-ce que j'ai le droit de fermer le 24 au soir ?"], /Fermer un soir de fête/],
    [["Mon serveur a 17 ans, il peut servir de l'alcool ?", "et travailler le soir ?"], /mineur le soir/],
    [["Il y a une odeur bizarre dans la chambre froide"], /odeur dans le frigo/],
    [["La hotte n'aspire plus bien"], /hotte aspire mal/],
    [["Les clients se plaignent d'une odeur"], /odeur en salle/],
    [["Je peux servir du poisson cru ?", "quelles règles ?"], /poisson cru/],
    [["Le terminal de paiement ne marche plus", "je fais comment pour encaisser ?"], /terminal de paiement/],
    [["Je gagne de l'argent ou j'en perds ?", "depuis quand ?"], /mois par mois/],
    [["Qui est en vacances la semaine prochaine ?", "ça va aller niveau équipe ?"], /planning|Assez de monde/],
  ])("%j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toMatch(titre);
  });

  it("compare la journée d'hier à d'habitude", async () => {
    expect((await dire("Le CA d'hier, c'est bon ou pas ?")).titre).toMatch(/face à d'habitude/);
    expect((await dire("Le CA d'hier ?", "et par rapport à d'habitude ?")).titre).toMatch(/face à d'habitude/);
  });

  it("calcule l'écart entre le meilleur et le pire mois", async () => {
    const b = await dire("C'est quoi mon meilleur mois ?", "quel écart entre les deux ?");
    // Juin : 30 × 370 € et 4 samedis à 100 € de plus. Février : 28 × 270 € et 4 samedis.
    expect(b.texte).toMatch(/^3\s540,00\s€ HT d'écart entre les deux\. Votre meilleur mois est juin 2026/);
  });

  it("garde les ventes d'un produit quand rien ne parle de le conserver", async () => {
    expect((await dire("Ventes d'huîtres")).titre).toMatch(/huitres/i);
  });
});

describe("relecture du 28 décembre", () => {
  it("ne dit jamais « aucune hausse » pour un fournisseur inconnu", async () => {
    const b = await dire("Les prix ont augmenté chez Zorglub ?");
    expect(b).toMatchObject({ sujet: "hausses", certitude: "absente" });
    expect(b.texte).not.toMatch(/Aucune hausse/);
  });

  it.each([
    [["Les impôts", "c'est quand ?"], /impôt/i],
    [["On est en règle pour le gaz ?"], /installations de gaz/],
    [["On est en règle pour l'électricité ?"], /électri/],
    [["Quel salaire pour un serveur ?"], /Quel salaire proposer/],
  ])("%j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toMatch(titre);
  });

  it("dit les pertes notées, et non les seuls produits jetés du registre", async () => {
    expect((await dire("On a jeté combien ce mois-ci ?")).titre).toBe("Pertes et gaspillage");
  });

  it.each([
    [["Je peux servir un tartare de bœuf ?", "quelles précautions ?"], /^Servir un tartare$/],
    [["Un carpaccio de bœuf", "je dois faire quoi ?"], /^Servir un tartare$/],
    [["Un carpaccio de saumon", "quelles règles ?"], /poisson cru/],
    [["Je peux servir un tartare ?", "quelles précautions ?"], /tartare ou un carpaccio/],
    [["Ma serveuse ne répond plus au téléphone et elle habite seule"], /injoignable/],
    [["Je peux payer les fournisseurs en retard ?"], /retard|fournisseur/i],
    [["Il me reste combien en caisse ce soir ?"], /Trésorerie/],
    [["La hotte n'aspire plus"], /hotte aspire mal/],
    [["Il reste combien dans la caisse ce soir ?"], /Moyens de paiement/],
  ])("%j", async (questions, titre) => {
    const b = await dire(...questions);
    expect(b.titre).toMatch(titre);
    expect(b.sujet).not.toBe("livraisons");
  });
});
