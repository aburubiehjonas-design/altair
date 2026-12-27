/** IA.LTAIR : questions neuves des tours 105 et 106 (C15-1506 à 1532). */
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
      rowHash: `tour105-${nom}-${n}`,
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
  T = await makeTenant("tour105");
  await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tours 105 et 106", () => {
  it.each([
    ["Je veux passer au paiement sans contact", "Le paiement sans contact"],
    ["Que se passe-t-il si je paie l'URSSAF en retard ?", "Payer l'URSSAF en retard"],
    ["Le nettoyage de la hotte est obligatoire ?", "Nettoyer la hotte"],
    ["Un enfant a renversé de l'eau", "Un sol mouillé"],
    ["J'attends 80 personnes samedi", "Beaucoup de monde attendu"],
    ["Ma terrasse est autorisée ?", "Installer une terrasse"],
    ["Combien coûte une terrasse ?", "Le prix de la terrasse sur le trottoir"],
    ["Il faut le SIRET du client sur la facture ?", "Les mentions d'une facture à une entreprise"],
    ["Je peux servir un tartare à un enfant ?", "De la viande crue pour un enfant"],
    ["Un client a vu une souris", "Un client a vu un nuisible"],
    ["L'équipe est payée si je ferme en août ?", "Fermer et payer l'équipe"],
    ["Je peux faire une béchamel avec du lait périmé ?", "DLC dépassée"],
    ["Un salarié absent ne répond pas", "Un salarié absent sans nouvelles"],
    ["Combien de temps je paie un salarié malade ?", "Payer un salarié en arrêt maladie"],
    ["Combien de tables pour 80 personnes ?", "Nombre de tables"],
    ["Je veux changer de caisse", "Changer de caisse"],
    ["Que faire avec trop de stock ?", "Écouler un stock trop gros"],
    ["Les frites sont trop salées", "Un plat raté en cuisine"],
    ["Un client a oublié sa carte bancaire", "La carte bancaire d'un client oubliée"],
    ["Salaire d'un temps partiel", "Le salaire à temps partiel"],
    ["Mauvaise note au contrôle d'hygiène", "Un mauvais contrôle d'hygiène"],
    ["Un serveur a eu une main brûlée", "Une brûlure"],
    ["Je paie un fournisseur en retard", "Payer une facture en retard"],
    ["On a un mariage de 60 personnes en juin", "Un groupe à recevoir"],
    ["Qui a fermé hier soir ?", "Dernier pointage"],
    ["Un salarié blessé a droit à quoi ?", "Payer un salarié en arrêt maladie"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });

  it.each([
    ["Un client veut une facture", "Il me faut son SIRET ?", "Les mentions d'une facture à une entreprise"],
    ["Le lait est périmé d'hier", "Je peux faire une béchamel avec ?", "DLC dépassée"],
    ["Je veux passer au paiement sans contact", "Ça coûte cher ?", "Le paiement sans contact"],
    ["La hotte est sale", "On la nettoie quand ?", "Nettoyer la hotte"],
    ["Un salarié ne vient plus depuis trois jours", "Il ne répond pas", "Un salarié absent sans nouvelles"],
    ["Ma terrasse est autorisée ?", "Je paie combien ?", "Le prix de la terrasse sur le trottoir"],
    ["Le ticket moyen baisse ?", "Comment je le remonte ?", "Faire monter le ticket moyen"],
    ["J'attends 80 personnes samedi", "Et de tables ?", "Nombre de tables"],
    ["Il y a un cafard dans la salle", "Un client l'a vu", "Un client a vu un nuisible"],
    ["Je dois payer l'URSSAF quand ?", "Et si je suis en retard ?", "Payer l'URSSAF en retard"],
    ["On peut servir du steak tartare ?", "Et à un enfant ?", "De la viande crue pour un enfant"],
    ["Je veux fermer en août", "L'équipe est payée ?", "Fermer et payer l'équipe"],
    ["Mon four chauffe mal", "J'appelle qui ?", "Qui appeler pour une panne"],
    ["Mon frigo ne refroidit plus", "Depuis combien de temps c'est bon ?", "Un appareil froid en panne"],
    ["Je veux changer de caisse", "Je garde mes anciennes ventes ?", "Changer de caisse"],
    ["Ma facture d'eau a doublé", "C'est une fuite ?", "Chercher une fuite d'eau"],
    ["Je veux embaucher un étudiant", "Et la nuit ?", "Heures d'un étudiant"],
    ["Le contrôle sanitaire passe demain", "Et si j'ai une mauvaise note ?", "Un mauvais contrôle d'hygiène"],
    ["Un serveur a eu une main brûlée", "Je le déclare où ?", "Accident au travail"],
    ["Un serveur a eu une main brûlée", "Il a droit à quoi ?", "Payer un salarié en arrêt maladie"],
    ["On a un mariage de 60 personnes en juin", "Je demande combien d'acompte ?", "Demander un acompte à un groupe"],
    ["On a un mariage de 60 personnes en juin", "Et s'ils annulent ?", "Acompte ou arrhes d'un client"],
    ["Mon serveur veut passer à mi-temps", "Son salaire change comment ?", "Le salaire à temps partiel"],
    ["Combien je dois à mes fournisseurs ?", "Et si j'attends janvier ?", "Payer une facture en retard"],
    ["Ça vaut le coup d'ouvrir le 1er janvier ?", "Combien ça coûte en personnel ?", "Jour férié travaillé"],
  ])("%s puis %s", async (avant, suite, titre) => {
    expect((await dire(avant, suite)).titre).toBe(titre);
  });

  // Une suite qui ne nomme aucun sujet ne tombe plus sur un chiffre au hasard.
  it.each([
    ["Mon four chauffe mal", "Je le répare ou je le change ?"],
    ["Mon chef demande une augmentation", "Il gagne combien ?"],
  ])("%s puis %s : pas de chiffre au hasard", async (avant, suite) => {
    const b = await dire(avant, suite);
    expect(b.sujet).toBe("definition");
    expect(b.texte).toMatch(/^Je n'ai pas ce détail à part/);
    expect(b.certitude).not.toBe("sure");
  });

  // … mais une vraie nouvelle question garde sa réponse.
  it.each([
    ["Mon four chauffe mal", "Quel est mon CA hier ?", "ca"],
    ["Mon chef demande une augmentation", "Combien j'ai en banque ?", "tresorerie"],
    ["Mon four chauffe mal", "CA hier", "ca"],
    ["La hotte est sale", "C'est quoi mon chiffre d'affaires de novembre ?", "ca"],
  ])("%s puis %s : le chiffre demandé", async (avant, suite, sujet) => {
    expect((await dire(avant, suite)).sujet).toBe(sujet);
  });

  it("ne dit plus que le bénéfice n'est pas compris", async () => {
    const b = await dire("Combien de bénéfice en novembre ?");
    expect(b.sujet).toBe("resultat");
    expect(b.texte).not.toMatch(/isoler/);
  });

  it("compte les tables", async () => {
    expect((await dire("Combien de tables pour 80 personnes ?")).texte).toMatch(/^20 tables de 4, ou 14 tables de 6/);
  });
});
