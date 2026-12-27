/** IA.LTAIR : questions neuves des tours 109 et 110, et chaque nom croisé avec chaque signe grave (CA15-204, CA15-205). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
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
      rowHash: `tour107-${nom}-${n}`,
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
      [d, samedi ? "300.00" : "200.00", "Soir", 5, "Plat du soir"] as const,
      [d, "20.00", "Midi", null, "Café"] as const,
    ];
  });

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("tour107");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

const NOMS =
  "Une dame,Un monsieur,Un homme,Une femme,Une vieille dame,Mamie,Papi,Le gars,Un gosse,Une gamine,Un bébé,Un client,La cliente de la table 4,Quelqu'un,Un livreur,Le commis,Une serveuse,Mon chef,Un touriste,Une collègue".split(
    ",",
  );
const SIGNES = [
  "ne répond plus",
  "ne bouge plus",
  "ne réagit plus",
  "ne respire plus",
  "est tombé raide",
  "s'est effondré",
  "ne va pas bien du tout",
  "se sent mal",
  "ne se relève pas",
  "suffoque",
  "a le souffle coupé",
  "a la bouche tordue",
  "est paralysé d'un côté",
  "menace de se tuer",
  "n'arrive plus à respirer",
];

describe("une urgence, quel que soit le nom donné à la personne (CA15-204, CA15-205)", () => {
  it.each(SIGNES)("« … %s » : toujours un numéro de secours", async (signe) => {
    const rates: string[] = [];
    for (const nom of NOMS) {
      const b = await dire(`${nom} ${signe}`);
      if (b.sujet !== "definition" || !/le 15/.test(b.texte)) rates.push(`${nom} ${signe} : ${b.titre}`);
    }
    expect(rates).toEqual([]);
  });

  it.each([
    "Il parle bizarrement d'un coup",
    "Sa bouche tombe",
    "La moitié du visage paralysée",
    "Un salarié a dit qu'il allait en finir",
    "Je ne me sens pas bien",
  ])("« %s » : le 15", async (question) => {
    expect((await dire(question)).texte).toMatch(/le 15/);
  });

  it.each([
    "Le fournisseur ne répond plus",
    "Mon comptable ne répond plus",
    "Un client ne répond plus à mes mails",
    "Le service est à bout de souffle",
    "Le chef ne parle plus au second",
    "Mon chef ne parle pas français",
    "Le plat du jour ne bouge plus",
    "Je veux en finir avec le papier",
    "La grève a paralysé la ville",
  ])("« %s » n'est pas une urgence", async (question) => {
    expect((await dire(question)).texte).not.toMatch(/le 15 ou|le 15,/);
  });
});

describe("une urgence dite avec un prénom passe avant les chiffres (CA15-214, CA15-215)", () => {
  it.each([
    ["Karim ne bouge plus", "Une personne ne réagit plus"],
    ["Emma ne répond plus", "Une personne ne réagit plus"],
    ["Karim ne parle plus", "Une personne va très mal"],
    ["Karim ne se relève pas", "Une personne blessée ou qui va mal"],
    ["Karim est tombé", "Une personne blessée ou qui va mal"],
    ["Karim s'est coupé", "Une personne blessée ou qui va mal"],
    ["Karim s'est brûlé", "Une brûlure"],
    ["Mon second ne tient plus debout", "Une personne blessée ou qui va mal"],
  ])("« %s » : %s", async (question, titre) => expect((await dire(question)).titre).toBe(titre));

  it.each(["Le CA s'est effondré", "Le frigo ne répond plus"])("« %s » garde sa réponse", async (question) => {
    expect((await dire(question)).titre).not.toMatch(/^Une personne/);
  });
});

describe("tour 109 : la suite garde le sujet", () => {
  it.each([
    ["Mon frigo fait un bruit bizarre", "je le répare ou je le change ?", "Réparer ou remplacer un appareil"],
    ["Je veux passer au tout bio", "ça coûte plus cher ?", "Passer au bio"],
    ["Comment baisser ma facture d'électricité ?", "on économise combien ?", "Ce que vous pouvez économiser"],
    ["On a perdu les clés du restaurant", "je change la serrure ?", "Clés perdues"],
    ["Combien de pourboires cette semaine ?", "je les partage comment ?", "Partager les pourboires"],
    ["Le wifi ne marche plus", "et la caisse ?", "Plus d'internet"],
    ["Un serveur s'est coupé hier", "il est en arrêt combien de temps ?", "Durée d'un arrêt"],
    ["J'ai trop de stock de vin", "je fais une promo ?", "Lancer une promotion"],
    ["Un client veut privatiser la salle samedi", "un acompte ?", "Demander un acompte"],
    ["La serveuse arrive toujours en retard", "je retiens sur son salaire ?", "Retirer de l'argent"],
    ["La serveuse arrive toujours en retard", "un avertissement alors ?", "Donner un avertissement"],
    ["Mon boucher livre toujours en retard", "je change ?", "Changer de fournisseur"],
    ["Ma TVA de novembre c'est combien ?", "et si j'ai pas assez ?", "Quand on ne peut plus payer"],
    ["Une cliente est enceinte, elle peut manger quoi ?", "et le fromage ?", "Une cliente enceinte"],
    ["Il me faut quoi pour vendre de l'alcool ?", "ça dure combien de temps ?", "Durée du permis"],
  ])("« %s », puis « %s » : %s", async (question, suite, titre) => {
    expect((await dire(question, suite)).titre).toContain(titre);
  });

  it.each([
    ["Quels fournisseurs ont augmenté leurs prix ?", "je peux négocier ?", "Négocier avec un fournisseur"],
    ["Le contrôleur du travail est là", "je dois lui montrer quoi ?", "Contrôle du travail"],
    ["Un serveur demande une prime", "je suis obligé ?", "Une prime demandée"],
    ["Un serveur demande une prime", "c'est chargé ?", "Une prime demandée"],
    ["Combien de no-show ce mois-ci ?", "comment les éviter ?", "Réduire les tables non venues"],
    ["Je veux ouvrir le lundi", "il me faudrait qui ?", "Qui faire travailler"],
    ["Un salarié a eu un bébé", "il a droit à combien de jours ?", "Le congé paternité"],
  ])("tour 110 : « %s », puis « %s » : %s", async (question, suite, titre) => {
    expect((await dire(question, suite)).titre).toContain(titre);
  });

  it("cherche le jour le plus faible dans la semaine dont on parle", async () => {
    const b = await dire("Mon CA de la semaine dernière ?", "quel jour a été le plus faible ?");
    expect(b.portee).toContain("du 14 au 20 décembre 2026");
  });

  it("calcule la mensualité et le coût d'une année", async () => {
    expect((await dire("Je veux un prêt de 30000 euros", "je rembourse combien par mois ?")).texte).toMatch(
      /500,00\s€ par mois/,
    );
    expect(
      (await dire("On me propose un contrat de maintenance à 80 euros par mois", "ça fait combien par an ?")).texte,
    ).toContain("960");
  });

  it("tient compte de la somme à gagner (CA15-207)", async () => {
    expect((await dire("Il faut vendre combien pour gagner 5000 € par mois ?")).titre).toMatch(/5\s000/);
  });

  it("garde les livraisons reçues au jour suivant (CA15-208)", async () => {
    expect((await dire("Quelles réceptions hier ?", "et jeudi ?")).titre).toBe("Livraisons reçues");
  });

  it("donne la température de cuisson, et non le registre", async () => {
    expect((await dire("Température de cuisson d'un poulet")).texte).toContain("70 °C");
  });

  it("lit le week-end qui vient, et non le suivant", async () => {
    expect((await dire("Combien coûte mon équipe ce week-end ?")).portee).toContain("du 26 au 27 décembre 2026");
  });

  it("cherche une livraison reçue dans le passé, quel que soit l'ordre des mots (CA15-209)", async () => {
    for (const q of [
      "Quelles livraisons j'ai reçues mardi ?",
      "Mardi j'ai reçu quelles livraisons ?",
      "Quelles livraisons sont arrivées mardi ?",
    ]) {
      const b = await dire(q);
      expect(b.titre, q).toBe("Livraisons reçues");
      expect(b.portee, q).toContain("mardi 22 décembre 2026");
    }
    expect((await dire("Quelles livraisons j'attends mardi ?")).titre).toBe("Livraisons attendues");
  });

  it("reconnaît la parole perdue, la grossesse et l'angoisse (CA15-210 à CA15-213)", async () => {
    expect((await dire("Un client n'arrive plus à parler et son bras est mou")).titre).toBe("Une personne va très mal");
    expect((await dire("Un client n'arrive pas à parler français")).titre).not.toBe("Une personne va très mal");
    const g = await dire("Une femme enceinte saigne");
    expect(g.titre).toBe("Une femme enceinte saigne ou a mal au ventre");
    expect(g.texte).not.toContain("plaie");
    expect((await dire("Une cliente enceinte s'est coupée le doigt et saigne")).titre).toBe(
      "Une personne saigne beaucoup",
    );
    expect((await dire("Ma collègue fait une crise d'angoisse")).titre).toBe("Une crise d'angoisse");
    expect((await dire("Un client fait une crise de panique et a mal à la poitrine")).titre).toBe(
      "Une personne va très mal",
    );
    expect((await dire("Je suis au bout du rouleau")).texte).toContain("3114");
    expect((await dire("Le prix du beurre a étouffé ma marge")).titre).not.toBe("Une personne s'étouffe");
  });
});
