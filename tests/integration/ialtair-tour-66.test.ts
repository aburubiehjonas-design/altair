/** IA.LTAIR : questions neuves du tour 66 (CA15-105 à 107, C15-607 à 628). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { comparaisons, lirePeriode } from "@/lib/ialtair/periode";
import { relireApresUneRegle } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { addDaysIso } from "@/lib/reports/period";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Ctx = Awaited<ReturnType<typeof makeTenant>>["ctx"];
let A: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (ctx: Ctx, ...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};
const dire = async (...questions: string[]) => (await poser(A.ctx, ...questions))[0]!;

/** Une adresse, avec le CA hors taxe de chaque date. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  jours: readonly (readonly [string, string, string?])[],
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
    jours.map(([businessDate, ht, service], n) => ({
      organizationId: t.org.id,
      establishmentId,
      batchId: lot!.id,
      businessDate,
      ticketRef: `${nom}-${n}`,
      category: "Plats",
      product: "Formule",
      quantity: "1",
      amountHt: ht,
      vatRate: "0",
      vatAmount: "0",
      amountTtc: ht,
      service: service ?? null,
      formatVersion: 2,
      rowHash: `tour66-${nom}-${n}`,
    })),
  );
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour66");
  await adresse(A, "Bistrot Test", [
    ["2024-12-25", "400"],
    ["2025-12-10", "640"],
    ["2025-12-25", "500"],
    ["2026-05-12", "300"],
    ["2026-08-12", "600"],
    ["2026-09-10", "200"],
    ["2026-10-10", "300"],
    ["2026-11-10", "900", "Midi"],
    ["2026-11-11", "600", "Soir"],
    ["2026-12-07", "50"],
    ["2026-12-12", "100"],
    ["2026-12-14", "100"],
    ["2026-12-17", "100"],
    ["2026-12-18", "150"],
    ["2026-12-19", "300"],
  ]);
});
afterAll(async () => {
  await pool.end();
});

const plat = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("la période d'avant part de la période citée", () => {
  it.each([
    [["CA d'octobre par rapport au mois d'avant"], "+50,0 % par rapport à septembre 2026"],
    [["Octobre contre le mois d'avant"], "+50,0 % par rapport à septembre 2026"],
    [["Novembre par rapport à septembre"], "× 7,5 par rapport à septembre 2026"],
    [["CA du 18 décembre par rapport à la veille"], "+50,0 % par rapport au jeudi 17/12/2026"],
    [["CA de lundi 14 décembre par rapport à la semaine d'avant"], "+100,0 % par rapport au lundi 07/12/2026"],
    [["CA du troisième trimestre par rapport au trimestre d'avant"], "à la période du 01/04/2026 au 30/06/2026"],
    [["CA d'octobre", "Par rapport au mois d'avant ?"], "+50,0 % par rapport à septembre 2026"],
    [["CA de samedi dernier", "Par rapport au samedi d'avant ?"], "+200,0 % par rapport au samedi 12/12/2026"],
    [["On a fait mieux que l'an dernier à Noël ?"], "+25,0 % par rapport au mercredi 25/12/2024"],
  ])("%s", async (questions, attendu) => {
    expect(plat((await dire(...questions)).texte)).toContain(attendu);
  });
  it("le même mois, un an avant, n'est pas le mois d'avant", async () => {
    const texte = plat((await dire("Compare ce mois-ci au même mois, un an avant")).texte);
    expect(texte).toContain("un an avant");
    expect(texte).not.toContain("novembre");
  });
  it.each([
    ["troisieme trimestre 2026", "2026-04-01", "2026-06-30"],
    ["premier semestre 2026", "2025-07-01", "2025-12-31"],
    ["premier trimestre 2026", "2025-10-01", "2025-12-31"],
  ])("%s", (dite, from, to) => {
    expect(comparaisons(lirePeriode(dite, "2026-12-24")!).avant).toEqual({ from, to });
  });
  it("décembre face à novembre dit d'abord plus ou moins", async () => {
    const t = await makeTenant("Tour66 prevision");
    const jours: [string, string][] = [];
    for (let j = "2025-09-01"; j < "2026-12-24"; j = addDaysIso(j, 1))
      jours.push([j, j < "2026-12-01" ? "100" : "200"]);
    await adresse(t, "Bistrot Quotidien", jours);
    const b = (await poser(t.ctx, "Est-ce que décembre sera meilleur que novembre ?"))[0]!;
    expect(plat(b.texte)).toMatch(/^Sans doute plus que novembre 2026 : .+ € HT de plus\. Environ /);
  });
  it("le midi face au soir donne l'écart", async () => {
    expect(plat((await dire("Le midi rapporte plus que le soir en novembre ?")).texte)).toContain(
      "Le midi fait 300,00 € de plus",
    );
  });
});

describe("ce que la personne annonce ou demande", () => {
  it.each([
    ["Je me suis fait voler ma carte bleue", "Votre carte bancaire perdue ou volée"],
    ["Un touriste peut payer combien en liquide ?", "Être payé en espèces"],
    ["On a annulé au dernier moment une table de 12", "Une grosse table annulée"],
    ["Mentions obligatoires sur une facture client", "Les mentions d'une facture à une entreprise"],
    ["Que faire des invendus ce soir ?", "Ce qui n'est pas vendu en fin de service"],
    ["Combien de factures en attente de validation", "Factures à valider"],
    ["Le gérant du bar d'à côté vend moins cher, je fais quoi ?", "Un concurrent bouge"],
    ["Un voisin se plaint des odeurs", "Un voisin se plaint des odeurs"],
    ["Un voisin se plaint du bruit", "Un voisin se plaint du bruit"],
    ["Un article du stock est négatif, pourquoi ?", "Un stock négatif"],
    ["J'ai une salariée qui revient de congé maternité", "Le retour d'un congé maternité"],
    ["Combien de paiements en carte bancaire hier", "Moyens de paiement"],
    ["Quelqu'un a annulé pour ce soir ?", "Réservations annulées"],
    ["Mes factures clients", "Factures de vos clients"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
});

describe("la question suivante garde le sujet", () => {
  it.each([
    [["Le lave-vaisselle fuit", "Ça peut attendre demain ?"], "Une panne qui attend ou non"],
    [["La chambre froide est en panne", "Ça peut attendre demain ?"], "Un appareil froid en panne"],
    [["Je peux ouvrir le 1er janvier ?", "C'est payé double ?"], "Jour férié travaillé"],
    [["Le cuisinier s'est brûlé la main", "Je dois le déclarer ?", "Dans quel délai ?"], "Accident du travail"],
    [
      ["On a reçu du poisson à 6 degrés", "Et si le livreur est déjà parti ?"],
      "Un problème vu après le départ du livreur",
    ],
    [
      ["Un client demande une facture au nom de sa société", "Quelles infos il me faut ?"],
      "Les mentions d'une facture à une entreprise",
    ],
    [["Un serveur veut ses congés en août, je peux refuser ?", "Je dois le prévenir quand ?"], "Délai pour les congés"],
    [["Mes ventes augmentent ?", "Depuis quand ?"], "Ventes par mois"],
  ])("%s", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });
  it("les clients venus pour la première fois ne sont pas tous les couverts", async () => {
    expect((await dire("Combien de clients sont venus pour la première fois")).sujet).not.toBe("couverts");
  });
  it("une autre durée garde la même embauche", () => {
    expect(relireApresUneRegle("30 heures", "embaucher un plongeur 20 heures cout par mois")).toBe(
      "embaucher un plongeur 30 heures cout par mois",
    );
  });
  it("« compare les deux » met la plus récente face à l'autre", async () => {
    const b = await dire("Le CA jour par jour en novembre", "Et le mois d'avant ?", "Compare les deux");
    expect(b.sujet).toBe("ca");
    expect(plat(b.texte)).toContain("× 5,0 par rapport à octobre 2026");
  });
});
