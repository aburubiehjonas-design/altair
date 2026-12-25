/** IA.LTAIR : midi et soir comparés à la période d'avant, règles du métier (audit 360°, tour 48, C15-431 à 437). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveServicePeriod } from "@/lib/services/finance/sales-settings";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (question: string): Promise<Bloc> => {
  const r = await repondre(A.ctx, question, vue, null, NOW);
  const b = r.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour48");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour48 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("le bon sujet (C15-431 à C15-436)", () => {
  it.each([
    ["Un salarié peut avoir un piercing au nez ?", "Bijoux, piercings et apparence"],
    ["Le personnel se lave-t-il bien les mains", "Le lavage des mains"],
    ["Le nouveau commence quand ?", "L'arrivée d'un salarié"],
    ["C'est quoi mon plat qui me coûte le plus cher à faire ?", "Coût des plats"],
    ["On a oublié de prendre la température ce matin", "Un relevé oublié"],
    ["Un client dit avoir trouvé un cheveu", "Un client a trouvé quelque chose dans son plat"],
    ["Il manque deux caisses de tomates dans la livraison", "Il manque des produits dans une livraison"],
    ["Je veux un prêt de 30000 euros, je peux ?", "Emprunter pour le restaurant"],
    ["Combien de vin on boit par table", "Tables de la salle"],
    ["Je pars en vacances 2 semaines, je fais quoi avant ?", "Préparer votre absence"],
    ["Tu te trompes, on a fait plus que ça", "Fiabilité de mes réponses"],
    ["Ça sert à quoi le prime cost ?", "Prime cost"],
    ["Un client a annulé sa table de 12", "Une grosse table annulée"],
    ["Est-ce que le prix du beurre va augmenter ?", "Les prix à venir"],
    ["Une cliente veut un remboursement", "Rembourser un client"],
    ["Je peux servir de l'alcool à emporter ?", "Vendre de l'alcool à emporter"],
    ["Je peux ouvrir jusqu'à 2h du matin ?", "Rester ouvert tard"],
    ["Combien de repas pour l'équipe hier ?", "Repas du personnel"],
    ["J'ai pas compris ta réponse", "Vérifier une réponse"],
    ["Je suis dans les clous sur le personnel ?", "Masse salariale"],
    ["Quel avoir j'attends de Metro ?", "Avoirs en attente"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("« Prévois-moi le chiffre du 31 » : le 31 à venir", async () => {
    const b = await dire("Prévois-moi le chiffre du 31");
    expect(b.sujet).toBe("prevision_ca");
    expect(b.portee ?? "").not.toContain("octobre");
  });
  it("un loyer et les ventes qu'il demande", async () =>
    expect((await dire("Je paie 12 000 € de loyer par mois, il faut que je vende combien ?")).texte).toContain(
      "120 000,00 € HT",
    ));
});

describe("midi et soir, comparés à la période d'avant (C15-437)", () => {
  // Un ticket de 10 couverts chaque soir à 20 h : 500 € en novembre, 400 € en décembre.
  beforeAll(async () => {
    const [e] = await db
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, A.ctx.organizationId));
    await saveServicePeriod(A.ctx, e!.id, { name: "Midi", start: "11:00", end: "16:00" });
    await saveServicePeriod(A.ctx, e!.id, { name: "Soir", start: "18:00", end: "23:30" });
    const ou = { organizationId: A.ctx.organizationId, establishmentId: e!.id };
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        ...ou,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: "tour48",
        rowCount: 46,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-11-01",
        periodTo: "2026-12-23",
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    await db.insert(schema.salesEntries).values(
      ["2026-11", "2026-12"].flatMap((mois) =>
        Array.from({ length: 23 }, (_, k) => {
          const montant = mois === "2026-11" ? "500.00" : "400.00";
          const jour = `${mois}-${String(k + 1).padStart(2, "0")}`;
          return {
            ...ou,
            batchId: batch!.id,
            businessDate: jour,
            ticketRef: `S${jour}`,
            formatVersion: 2,
            soldTime: "20:00:00",
            product: "Plat du jour",
            category: "Cuisine",
            quantity: "10",
            amountHt: montant,
            vatRate: "0.1000",
            vatAmount: "0.00",
            amountTtc: montant,
            covers: 10,
            rowHash: `S${jour}`,
          };
        }),
      ),
    );
  });
  it("le ticket moyen du soir a baissé", async () => {
    const { texte } = await dire("Le ticket moyen du soir a baissé ?");
    expect(texte).toContain("40,00 € TTC par couvert le soir");
    expect(texte).toContain("en baisse de 20 %");
    expect(texte).toContain("50,00 €, du 1er au 23 novembre 2026");
  });
  it("les ventes du soir aussi", async () =>
    expect((await dire("CA du soir en décembre")).texte).toContain("20,0 % de moins"));
});

describe("le coût d'une fermeture suit la durée écrite (CA15-78)", () => {
  // 500 € par soir en novembre : 5 jours valent 2 500 €, en chiffres comme en lettres.
  it.each([
    ["Si je ferme 5 jours du 1er au 20 novembre 2026, je perds combien ?", "2 500,00 €", "5 jours"],
    ["Si on ferme cinq jours du 1er au 20 novembre 2026, je perds combien ?", "2 500,00 €", "5 jours"],
    ["Fermer quinze jours du 1er au 20 novembre 2026 me coûterait combien ?", "7 500,00 €", "15 jours"],
    ["Fermer 10 jours du 1er au 20 novembre 2026, je perds combien ?", "5 000,00 €", "10 jours"],
    ["Je ferme trois jours le 5 novembre 2026, combien je perds ?", "1 500,00 €", "3 jours"],
    ["Combien me coûterait une fermeture de deux semaines du 1er au 20 novembre 2026 ?", "7 000,00 €", "14 jours"],
    ["Si je ferme une semaine et demie du 1er au 20 novembre 2026 je perds combien ?", "5 500,00 €", "11 jours"],
  ])("%s", async (q, perte, duree) => {
    const b = await dire(q);
    expect(b.titre).toBe("Si vous fermez");
    expect(b.texte).toContain(`Environ ${perte} HT de ventes en moins pour ${duree}`);
  });
  it("une durée plus longue que la date écrite est dite", async () =>
    expect((await dire("Je ferme trois jours le 5 novembre 2026, combien je perds ?")).aSavoir?.join(" ")).toContain(
      "3 jours à partir du 05/11/2026",
    ));
  it("« quelques jours » : la réponse dit qu'elle compte tout", async () =>
    expect((await dire("Si je ferme quelques jours du 1er au 20 novembre 2026 je perds combien ?")).texte).toMatch(
      /^Vous n'avez pas écrit combien de jours/,
    ));
  it("cinq kilos comme 5 kilos", async () => {
    const lettres = await dire("Cinq kilos à 180 g ça fait combien de portions ?");
    expect(lettres.titre).toBe("Nombre de portions");
    expect(lettres.texte).toBe((await dire("Combien de portions dans 5 kg à 180 g ?")).texte);
  });
});

describe("dangers signalés par le contre-audit (C15-438)", () => {
  it.each([
    ["La friteuse s'est enflammée", "Un feu en cuisine"],
    ["Un cycliste s'est fait renverser devant la terrasse", "Une personne blessée ou qui va mal"],
    ["Le lustre est en train de se décrocher", "Un plafond ou un mur qui menace de tomber"],
    ["Maël a respiré la fumée du four", "Une personne blessée ou qui va mal"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
  it("« La sauce s'est renversée » n'est pas une blessure", async () =>
    expect((await dire("La sauce s'est renversée")).titre).not.toContain("blessée"));
});

describe("les autres façons de demander le coût d'une fermeture (CA15-78, suite)", () => {
  // Novembre 2026 : 500 € par soir, donc 500 € par jour ; 1er novembre = dimanche.
  it.each([
    ["Fermeture de 8 jours du 1er au 20 novembre 2026, combien de ventes perdues ?", "4 000,00 €", "8 jours"],
    ["Fermer six jours du 1er au 20 novembre 2026", "3 000,00 €", "6 jours"],
    ["Nous fermons deux semaines et demie du 1er au 20 novembre 2026", "9 000,00 €", "18 jours"],
    ["Vingt-et-un jours de fermeture le 1er novembre 2026", "10 500,00 €", "21 jours"],
    ["Je baisse le rideau une dizaine de jours du 1er au 20 novembre 2026", "5 000,00 €", "10 jours"],
    ["Pertes pour une fermeture de quinze jours du 1er au 20 novembre 2026", "7 500,00 €", "15 jours"],
    ["Congés d'été : on ferme du 1er au 10 novembre 2026, perte ?", "5 000,00 €", "10 jours"],
    ["Si on ferme entre le 1er et le 10 novembre 2026, quelle perte ?", "5 000,00 €", "10 jours"],
    ["Si je n'ouvre pas du 1er au 10 novembre 2026 je perds combien ?", "5 000,00 €", "10 jours"],
    ["Fermer 3 jours à la Toussaint 2026", "1 500,00 €", "3 jours"],
    ["Fermer les lundis de novembre 2026 me coûte combien ?", "", "lundis"],
  ])("%s", async (q, perte, duree) => {
    const b = await dire(q);
    expect(b.titre).toBe("Si vous fermez");
    expect(b.texte).toContain(perte);
    expect(b.texte).toContain(duree);
    expect(b.certitude).not.toBe("sure");
  });
  it.each([
    "Fermeture de caisse, il manque 20 euros",
    "Qui fait la fermeture ce soir ?",
    "Combien de jours de fermeture en novembre 2026 ?",
    "Quel est le jour de fermeture ?",
  ])("« %s » n'est pas une fermeture à chiffrer", async (q) =>
    expect((await dire(q)).titre).not.toBe("Si vous fermez"),
  );
  it("une partie du restaurant : ses ventes ne sont pas connues, et la réponse le dit", async () => {
    const b = await dire("Fermer la terrasse en novembre 2026, je perds combien ?");
    expect(b.certitude).toBe("absente");
    expect(b.texte).toContain("Je ne connais pas les ventes de cette partie du restaurant (terrasse)");
  });
  it("« combien de portions de 180 g dans cinq kilos » : 27", async () =>
    expect((await dire("Combien de portions de 180 g dans cinq kilos ?")).texte).toMatch(/^27 portions/));
});

describe("tournures signalées par le contre-audit (CA15-79)", () => {
  it.each([
    ["La plonge a un doigt coincé dans la chaîne", "Une personne blessée ou qui va mal"],
    ["La crème expire demain, je la mets à la poubelle ?", "Un produit bientôt périmé"],
    ["Quelle part de clients vient de l'étranger", "Qui sont vos clients"],
    ["J'ai beaucoup d'Américains ?", "Qui sont vos clients"],
    ["Les huîtres sont arrivées chaudes", "Livraison trop chaude"],
    ["Je ne trouve plus les clés du restaurant", "Clés perdues ou volées"],
    ["On m'a pris les clés du local", "Clés perdues ou volées"],
  ])("%s", async (q, titre) => expect((await dire(q)).titre).toBe(titre));
});
