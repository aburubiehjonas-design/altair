/** IA.LTAIR : questions neuves des tours 146 à 148. */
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
      rowHash: `tour115-${nom}-${n}`,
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
  T = await makeTenant("tour140");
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

describe("tours 146 et 147", () => {
  it.each([
    [["Mes ventes à emporter ce mois-ci", "laquelle me rapporte le plus ?"], /Ventes par canal/],
    [["Nadia est arrivée en retard hier ?", "combien de fois ce mois-ci ?"], /Retards/],
    [["Je peux changer les horaires du jour au lendemain ?"], /Prévenir l'équipe/],
    [["Je peux changer les horaires du jour au lendemain ?", "il refuse"], /refuse son nouvel horaire/],
    [["Mon salarié a posé un arrêt de travail", "il doit m'envoyer quoi ?"], /arrêt de travail à vous envoyer/],
    [["Un extra pour samedi, je fais comment ?"], /Prendre un extra/],
    [["Un extra pour samedi, je fais comment ?", "il faut un contrat ?"], /papiers d'un extra/],
    [["Un client a une allergie aux fruits de mer", "et s'il fait une réaction ?"], /réaction allergique/],
    [["J'ai fait tomber un steak par terre"], /tombé par terre/],
    [["La DLC du beurre est dépassée d'un jour"], /^DLC dépassée/],
    [["Faut-il une hotte pour une friteuse ?"], /Faut-il une hotte/],
    [["Le TPE ne marche plus", "comment j'encaisse ?"], /terminal de paiement/],
    [["La caisse est en panne", "comment j'encaisse ?"], /La caisse ou son imprimante/],
    [["C'est quoi le coefficient multiplicateur ?", "et pour le vin ?"], /coefficient des boissons/],
    [["Je reçois trop de notifications"], /Choisir les alertes que vous recevez/],
    [["Mes ventes du 24 décembre 2025", "j'étais ouvert ?"], /Chiffre d'affaires/],
    [["Le plus gros achat du mois"], /Factures d'achat/],
    [["Je dépense trop en boissons ?"], /Coût matière/],
    [["Je veux réduire mes charges", "par quoi je commence ?"], /rentabilité/],
    [["Combien j'ai de congés à payer ?"], /Congés payés restants/],
    [["Je dois payer le jour de Noël s'ils ne travaillent pas ?"], /Fermer un jour férié/],
    [["Deux salariés se disputent", "l'un a frappé l'autre"], /personne violente/],
    [["Un candidat vient faire un essai demain", "je dois le payer ?"], /essai avant l'embauche/],
    [["Trois clients malades après le repas", "je dois le déclarer ?"], /client a été malade/],
    [["Quelle température pour le vin rouge ?"], /température du vin/],
    [["Le bac à graisse déborde"], /bac à graisse/],
    [["Mon enseigne ne s'allume plus"], /enseigne/],
    [["Je dois afficher mes prix dehors ?", "et les vins ?"], /les prix dehors/],
    [["Un client veut rester après la fermeture"], /ne partent pas/],
    [["On me propose de racheter mon fonds", "ça vaut combien ?"], /Valeur du restaurant/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));

  it("ne dit jamais de jeter un produit parce que sa DDM est passée", async () => {
    const b = await dire("La DLC du beurre est dépassée d'un jour", "et une DDM ?");
    expect(b.titre).toBe("DDM dépassée");
    expect(b.texte).toMatch(/^Vous pouvez encore l'utiliser/);
  });
  it("dit que l'eau du robinet ne se fait pas payer", async () =>
    expect((await dire("Je peux faire payer l'eau ?")).texte).toMatch(/^L'eau du robinet, non/));
});

describe("tour 148", () => {
  it.each([
    [["Combien je perds avec les pertes ?", "sur quel produit ?"], /Pertes/],
    [["Quand arrive ma prochaine livraison ?", "elle vient de qui ?"], /Livraisons attendues/],
    [["Le contrat de qui finit bientôt ?"], /Contrats de l'équipe/],
    [["Mon salarié veut une augmentation", "de 100 € par mois, ça me coûte quoi ?"], /Coût d'une augmentation/],
    [["Je peux payer au SMIC ?"], /^SMIC$/],
    [["Je peux payer au SMIC ?", "c'est combien net ?"], /Salaire net estimé/],
    [["Un salarié a perdu un proche", "combien de jours ?"], /congé pour un décès/],
    [["Congé pour décès d'un proche"], /congé pour un décès/],
    [["Un salarié se marie"], /congé pour un mariage/],
    [["Je dois faire une visite médicale ?", "dans quel délai ?"], /délai de la visite médicale/],
    [["On me demande le PMS"], /Plan de maîtrise sanitaire/],
    [["On m'a mis une étoile sans commentaire"], /une étoile sans explication/],
    [["Je veux faire une promo sur les pizzas", "de 20 %, je gagne encore ?"], /Ventes à retrouver/],
    [["Combien coûte un site internet ?"], /site internet/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
  it("compare cette année à l'autre, et annonce qu'un contrôle n'a pas de date", async () => {
    expect((await dire("Croissance depuis l'année dernière")).texte).toMatch(/du 1er janvier au .* 2026\)/);
    expect((await dire("Le contrôle d'hygiène c'est quand ?")).titre).toBe("Contrôle officiel");
    expect((await dire("Le dernier contrôle d'hygiène c'était quand ?")).titre).toBe("Contrôles sanitaires officiels");
  });
  it("ne tient pas « deux lignes » pour une donnée", async () => {
    const b = await dire("Donne-moi les chiffres d'hier en deux lignes");
    expect(b.sujet).toBe("ca");
    expect(b.texte).not.toMatch(/pas compris/);
  });
});

describe("retours de la relecture (CA15-253)", () => {
  it.each([
    [["Je suis assuré si un client tombe ?"], /se blesse chez vous/],
    [["Quelqu'un a forcé la caisse"], /forcée|vol/i],
    [["On a essayé de forcer la porte"], /forcée|vol/i],
    [["On a trouvé le coffre ouvert en arrivant"], /forcée|vol/i],
    [["Le chien d'un client"], /chien/],
    [["La livraison est arrivée chaude"], /Livraison trop chaude/],
    [["Quel jour j'ai le moins de personnes au planning la semaine prochaine ?"], /Qui travaille/],
    [["Un client refuse de payer", "et s'il part ?"], /part sans payer/],
  ])("%j", async (qs, titre) => expect((await dire(...qs)).titre).toMatch(titre));
});
