/** IA.LTAIR : questions neuves du tour 64 (CA15-101, CA15-102, C15-571 à 590). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { toDecimal } from "@/lib/finance";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { seuilDemande } from "@/lib/ialtair/seuils";
import { relireApresUneRegle } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Ctx = Awaited<ReturnType<typeof makeTenant>>["ctx"];
let A: Awaited<ReturnType<typeof makeTenant>>;
let V: Awaited<ReturnType<typeof makeTenant>>;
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

/** Une adresse, avec des ventes datées du 23 décembre si on en donne. */
async function adresse(
  t: Awaited<ReturnType<typeof makeTenant>>,
  nom: string,
  lignes: readonly {
    produit: string;
    famille: string;
    qte: string;
    ht: string;
    ticket: string;
    serveur?: string;
  }[] = [],
) {
  const companyId = (await createCompany(t.ctx, { legalName: `${nom} SAS` })).id;
  const establishmentId = (await createEstablishment(t.ctx, { companyId, name: nom })).id;
  if (lignes.length) {
    const total = lignes.reduce((n, x) => n.plus(toDecimal(x.ht)), toDecimal("0")).toString();
    const [lot] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: t.org.id,
        establishmentId,
        source: "csv_altair_v2",
        fileName: "ventes.csv",
        fileSha256: "0".repeat(64),
        rowCount: lignes.length,
        totalHt: total,
        totalTtc: total,
        periodFrom: "2026-12-23",
        periodTo: "2026-12-23",
        status: "completed",
        importedBy: t.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    await db.insert(schema.salesEntries).values(
      lignes.map((x, n) => ({
        organizationId: t.org.id,
        establishmentId,
        batchId: lot!.id,
        businessDate: "2026-12-23",
        ticketRef: x.ticket,
        category: x.famille,
        product: x.produit,
        quantity: x.qte,
        amountHt: x.ht,
        vatRate: "0",
        vatAmount: "0",
        amountTtc: x.ht,
        serverName: x.serveur ?? null,
        formatVersion: 2,
        rowHash: `tour64-${n}`,
      })),
    );
  }
  return establishmentId;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour64");
  await adresse(A, "Café Test");
  V = await makeTenant("Tour64 ventes");
  const bistrot = await adresse(V, "Bistrot Ventes", [
    { produit: "Café", famille: "Boissons chaudes", qte: "10", ht: "100", ticket: "1", serveur: "Alix" },
    { produit: "Thé", famille: "Boissons chaudes", qte: "4", ht: "100", ticket: "2", serveur: "Noa" },
    { produit: "Formule midi", famille: "Plats", qte: "4", ht: "100", ticket: "2", serveur: "Noa" },
    { produit: "Tarte au citron", famille: "Desserts", qte: "20", ht: "200", ticket: "2", serveur: "Noa" },
    { produit: "Vin", famille: "Vins", qte: "5", ht: "100", ticket: "3" },
  ]);
  await db.insert(schema.employees).values(
    ["Noa", "Zoé"].map((firstName, n) => ({
      organizationId: V.org.id,
      establishmentId: bistrot,
      registryNumber: 6400 + n,
      team: "Salle",
      firstName,
      birthName: "Test",
      lastName: "Test",
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

const plat = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("une question sur les chiffres du restaurant", () => {
  it.each([
    ["Combien coûte la formule midi ?", "Prix de vente : formule midi", "25,00 €"],
    ["Combien vaut le plat du jour ?", "Prix de vente : plat du jour", "aucune vente"],
    ["Combien d'argent j'ai mis de côté pour la TVA ?", "TVA des ventes", "n'est pas connue ici"],
    ["Combien je paie de cotisations ?", "Cotisations sociales", "je ne donne pas les cotisations seules"],
  ])("%s", async (question, titre, texte) => {
    const b = (await poser(V.ctx, question))[0]!;
    expect(b.titre).toBe(titre);
    expect(plat(b.texte)).toContain(texte);
  });
  it("le plat le plus commandé le midi se compte par service", () => {
    expect(seuilDemande("quel est le plat le plus commande le midi")).toMatchObject({
      genre: "ventes_du_service",
      service: "midi",
      sens: "haut",
    });
  });
  it("un prénom sans vente ou inconnu est dit", async () => {
    const zoe = plat((await poser(V.ctx, "Le chiffre de Noa et Zoé"))[0]!.texte);
    expect(zoe).toContain("400,00 € HT");
    expect(zoe).toContain("Aucune vente à ce nom sur la période : Zoé");
    expect(plat((await poser(V.ctx, "Le chiffre de Noa et Gaspard"))[0]!.texte)).toContain(
      "Je ne trouve pas « gaspard » dans l'équipe",
    );
  });
});

describe("ce que la personne annonce ou demande", () => {
  it.each([
    ["Mon cuisinier a un titre de séjour expiré", "Un titre de séjour expiré"],
    ["Un anglais veut régler en livres sterling", "Un paiement en espèces à refuser ou non"],
    ["Je peux faire payer la boîte pour les restes ?", "Un client veut emporter ses restes"],
    ["Un client veut payer 1500 euros en liquide", "Être payé en espèces"],
    ["Si je ferme le 14 juillet je dois payer mes salariés ?", "Fermer un jour férié et payer l'équipe"],
    ["L'inspecteur de l'hygiène passe jeudi", "Lors d'un contrôle d'hygiène"],
    ["Combien d'extincteurs il me faut ?", "Les extincteurs obligatoires"],
    ["Un client me dit que c'est trop cher", "Un client trouve que c'est cher"],
    ["Le chef veut changer la carte", "Changer la carte du restaurant"],
    ["Combien de tables on peut faire samedi ?", "Combien de clients vous pouvez servir"],
    ["Mon patron ne me paie pas mes heures sup", "Des heures qui ne sont pas payées"],
    ["La musique est trop forte", "Le volume de la musique"],
    ["J'ai perdu ma licence", "Une licence perdue"],
    ["Je peux congeler la viande ?", "Congeler un produit soi-même"],
    ["Je peux recongeler un produit ?", "Recongeler un produit"],
    ["Faut-il afficher les prix dehors ?", "Afficher la carte et les prix dehors"],
    ["Mes clients viennent d'où ?", "D'où viennent vos clients"],
    ["Combien de temps avant de récupérer mon investissement ?", "Récupérer un investissement"],
    ["J'ai deux extras samedi, je les déclare quand ?", "DPAE"],
    ["Si je ferme le 14 juillet je perds combien ?", "Si vous fermez"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("une formule à volonté reste une exception pour les restes", async () => {
    expect((await dire("Je peux refuser la boîte pour les restes ?")).texte).toContain("à volonté");
  });
});

describe("la question suivante garde le sujet", () => {
  it.each([
    ["combien lou a vendu hier", "et ses horaires", "les horaires de lou hier"],
    ["quel est le salaire de lou", "et son contrat finit quand", "le contrat de lou finit quand"],
    ["une cliente est allergique aux arachides", "quels plats elle peut manger", "plats sans arachides"],
    ["un client a trouve un cheveu dans son plat", "je dois le rembourser", "je dois rembourser un client"],
    ["je veux ouvrir le dimanche", "ca me couterait combien", "combien coute une journee d ouverture"],
    ["je veux embaucher un cuisinier", "c est possible avec mes chiffres", "si j embauche"],
  ])("%s, puis %s", (derniere, texte, lue) => {
    expect(relireApresUneRegle(texte, derniere)).toBe(lue);
  });
  it.each([
    ["Est-ce que tout le monde a pointé hier ?", "Qui a oublié ?", "Pointages manquants"],
    ["J'ai trop de factures à payer", "Je paie laquelle en premier ?", "Factures à payer"],
  ])("%s, puis %s", async (premiere, seconde, titre) => {
    expect((await dire(premiere, seconde)).titre).toBe(titre);
  });
});
