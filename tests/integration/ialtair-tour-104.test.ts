/** IA.LTAIR : questions neuves du tour 104 (C15-1471 à 1505). */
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
      rowHash: `tour104-${nom}-${n}`,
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
  T = await makeTenant("tour104");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 104", () => {
  it.each([
    ["Le stagiaire est payé ?", "Payer un stagiaire"],
    ["Un apprenti peut faire des heures sup ?", "Heures supplémentaires d'un jeune"],
    ["Un cuisinier fume dans la cuisine", "Un salarié qui fume à l'intérieur"],
    ["J'ai reçu un recommandé d'un ancien salarié", "Un ancien salarié vous réclame de l'argent"],
    ["J'ai reçu une lettre recommandée", "Une lettre recommandée reçue"],
    ["Un client se plaint", "Un client mécontent"],
    ["Un client est mécontent de son plat", "Un client n'aime pas son plat"],
    ["On a eu un départ de feu", "Un feu en cuisine"],
    ["Un serveur parle mal aux clients", "Un salarié désagréable avec les clients ou l'équipe"],
    ["Le client parle mal à mon serveur", "Une personne violente"],
    ["Mon plongeur dort au travail", "Un salarié qui ne travaille pas pendant le service"],
    ["J'ai besoin d'un prêt", "Emprunter pour le restaurant"],
    ["Il me faut combien de pain pour demain ?", "Quantité à prévoir"],
    ["Un apprenti commence lundi", "L'arrivée d'un nouveau salarié"],
    ["Un client se plaint d'avoir eu mal au ventre", "Un client a été malade"],
    ["Un client saoul crie en salle", "Un client ivre"],
    ["Un client se plaint du prix", "Un client trouve que c'est cher"],
    ["Un serveur dit qu'il a mal au dos", "Une personne blessée ou qui va mal"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it.each([
    ["On a cassé une vitre", "L'assurance paie ?", "Une vitre cassée"],
    ["Une serveuse est enceinte", "Son congé dure combien ?", "Durée du congé maternité"],
    ["Un inspecteur du travail est là", "Je peux refuser ?", "Refuser un contrôle du travail"],
    ["Il y a eu une coupure d'eau ce matin", "On peut ouvrir ce midi ?", "Plus d'eau au restaurant"],
    ["Il me manque 40 euros en caisse", "Je peux lui demander de rembourser ?", "Casse ou perte par un salarié"],
    ["Le camion de livraison est en retard", "Je l'attends depuis 2 heures", "Un livreur en retard"],
    [
      "J'ai reçu un recommandé d'un ancien salarié",
      "Il demande 3000 euros",
      "Un ancien salarié vous réclame de l'argent",
    ],
    ["On a eu un départ de feu", "C'est éteint", "Un feu éteint"],
    ["On a eu un départ de feu", "Je préviens qui ?", "Un feu en cuisine"],
    ["Un client a cassé un verre", "Il doit payer ?", "Un client casse quelque chose"],
    ["La livraison de boissons arrive quand ?", "Et si je ne suis pas là ?", "Recevoir une livraison sans vous"],
    ["Une réservation de 20 personnes annule", "Je garde l'acompte ?", "Acompte ou arrhes d'un client"],
    ["Un salarié refuse de porter sa tenue", "C'est une faute ?", "Un salarié refuse une tâche"],
    ["J'ai payé deux fois la même facture", "Comment je récupère l'argent ?", "Récupérer une facture payée deux fois"],
    ["Le chiffre d'hier est faux", "Il manque des tickets", "Des ventes fausses ou absentes"],
    ["Un serveur parle mal aux clients", "Je lui dis quoi ?", "Un salarié désagréable avec les clients ou l'équipe"],
    ["On a retrouvé une souris", "Je dois fermer ?", "Fermer à cause d'un nuisible"],
    ["Un stagiaire est arrivé", "Je le paie ?", "Payer un stagiaire"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  it("pèse l'achat dit juste avant", async () => {
    const b = await dire("La machine à café coûte 6 000 euros", "Je peux me la payer ?");
    expect(b.sujet).toBe("tresorerie");
    expect(b.titre).toBe("Trésorerie");
  });

  it("cherche la cause quand on demande « grâce à quoi ? »", async () => {
    expect((await dire("Ça va mieux que l'année dernière ?", "Grâce à quoi ?")).texte).toMatch(
      /Je ne vois pas|Je vois/,
    );
  });

  // Un feu qui continue ne reçoit jamais la consigne d'un feu éteint (CA15-194, CA15-195).
  it.each([
    "Le feu ne s'éteint pas",
    "Le feu s'éteint pas",
    "Je n'arrive pas à éteindre le feu",
    "On n'arrive pas à l'éteindre, le feu continue",
    "Le feu n'est pas éteint",
    "Le feu n'est pas encore éteint",
    "Le feu n'est toujours pas maîtrisé",
    "Impossible d'éteindre le feu",
    "Le feu a repris",
    "Le feu est reparti",
  ])("fait sortir tout le monde : %s", async (q) => {
    const b = await dire(q);
    expect(b.titre).toBe("Un feu qui ne s'éteint pas");
    expect(b.texte).toMatch(/Faites sortir tout le monde.*18 ou le 112/);
  });

  it.each(["Il y a le feu en cuisine", "Il y a le feu", "Au feu", "Ça brûle en cuisine"])(
    "lit un feu : %s",
    async (q) => {
      expect((await dire(q)).titre).toBe("Un feu en cuisine");
    },
  );

  it.each([
    ["Le feu est éteint", "Un feu éteint"],
    ["On a éteint le feu", "Un feu éteint"],
    ["Le feu est éteint, plus de fumée", "Un feu éteint"],
    ["Feu éteint mais un cuisinier est brûlé", "Un feu et une personne brûlée"],
    ["Je me suis brûlé", "Une brûlure"],
    ["Le feu de la gazinière s'éteint tout seul", "Un brûleur à gaz qui s'éteint"],
  ])("ne confond pas : %s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });

  it.each([
    ["On a eu un départ de feu", "On n'arrive pas à l'éteindre"],
    ["Le feu est éteint", "Il a repris"],
  ])("%s puis %s", async (avant, suite) => {
    expect((await dire(avant, suite)).titre).toBe("Un feu qui ne s'éteint pas");
  });

  it.each(["Une alarme ne s'éteint pas", "Combien coûte un pot-au-feu ?", "Il y a un feu de bois dans la salle"])(
    "n'annonce pas d'incendie : %s",
    async (q) => {
      expect((await dire(q)).titre).not.toMatch(/feu/);
    },
  );

  // Le bénéfice demandé n'est pas un montant de ventes (CA15-196).
  it("calcule pour un bénéfice, et non pour des ventes", async () => {
    const b = await dire("Combien de clients pour avoir 1 500 € de bénéfice par semaine ?");
    expect(b.sujet).toBe("seuil");
    expect(b.titre).toMatch(/^Ventes pour gagner 1\s500,00\s€ par semaine$/);
    expect((await dire("Combien de clients pour faire 1 500 € ?")).sujet).toBe("couverts");
  });
});
