/** IA.LTAIR : questions neuves du tour 65 (CA15-103, CA15-104, C15-591 à 606). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { toDecimal } from "@/lib/finance";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { lirePeriode } from "@/lib/ialtair/periode";
import { relireApresUneRegle } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { reference } from "@/lib/services/steering/ialtair-periodes";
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
        rowHash: `tour65-${n}`,
      })),
    );
  }
  return establishmentId;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour65");
  await adresse(A, "Café Test");
  V = await makeTenant("Tour65 ventes");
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

describe("une période comparée à celle d'avant", () => {
  const today = "2026-12-24";
  it.each([
    ["novembre", "mois d avant", "2026-10-01", "2026-10-31"],
    ["semaine derniere", "semaine d avant", "2026-12-07", "2026-12-13"],
    ["du 14/12/2026 au 20/12/2026", "periode precedente", "2026-12-07", "2026-12-13"],
    ["novembre", "octobre", "2026-10-01", "2026-10-31"],
  ])("%s par rapport à %s", (principale, contre, from, to) => {
    const r = reference(lirePeriode(principale, today)!, contre, today)!;
    expect(r.period).toEqual({ from, to });
  });
});

describe("ce que la personne annonce ou demande", () => {
  it.each([
    ["Un client veut payer 1500 euros en liquide", "Être payé en espèces"],
    ["Combien un touriste peut payer en espèces ?", "Être payé en espèces"],
    ["Le récépissé de mon commis est périmé", "Un titre de séjour expiré"],
    ["Une boîte pour emporter le reste du plat, c'est obligatoire ?", "Un client veut emporter ses restes"],
    ["Ma carte bancaire à changer", "Votre carte bancaire à changer"],
    ["La carte d'un client a expiré", "La carte d'un client est refusée"],
    ["Je ferme à Noël, je paie mes serveurs ?", "Fermer un jour férié et payer l'équipe"],
    ["Le contrôleur d'hygiène est annoncé lundi", "Lors d'un contrôle d'hygiène"],
    ["En combien de temps je rembourse mon four ?", "Récupérer un investissement"],
    ["Un serveur est parti avec la caisse", "Un salarié et de l'argent disparu"],
    ["C'est quoi la différence entre brut et net ?", "Salaire brut et salaire net"],
    ["Je dois faire un inventaire quand ?", "Quand faire l'inventaire"],
    ["Quand est mon dernier inventaire ?", "Dernier inventaire"],
    ["Le nouveau serveur commence lundi, je prépare quoi ?", "L'arrivée d'un nouveau salarié"],
    ["Je dois donner les pourboires à qui ?", "Partager les pourboires"],
    ["Je dois déclarer les pourboires ?", "Impôt sur les pourboires"],
    ["Quand compter mon stock ?", "Quand faire l'inventaire"],
    ["Combien de pourboires ce mois-ci ?", "Pourboires"],
    ["On m'a livré 10 kg au lieu de 5", "Une livraison qui ne correspond pas"],
    ["Un client attend depuis 40 minutes", "Un client attend depuis trop longtemps"],
    ["Je peux refuser un congé ?", "Une demande de congé"],
    ["Un groupe a annulé au dernier moment", "Des clients qui annulent ou ne viennent pas"],
    ["Quel produit me rapporte le plus ?", "Produits les plus vendus"],
    ["Un client demande un plat sans porc", "Plats végétariens, vegan, halal"],
    ["Le lait est périmé depuis hier", "DLC dépassée"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("le plafond d'un touriste est de 10 000 €", async () => {
    const texte = plat((await dire("Un touriste peut payer jusqu'à combien en espèces ?")).texte);
    expect(texte).toContain("10 000 €");
    expect(texte).not.toContain("15 000");
  });
});

describe("la question suivante garde le sujet", () => {
  it.each([
    ["j ai commande trop de poisson", "j en fais quoi", "j ai commande trop de poisson"],
    ["le four ne chauffe plus", "qui je peux appeler", "qui appeler pour une panne"],
    ["qui a demande des conges", "je dois accepter", "un salarie demande un conge"],
    ["un client est ivre", "je peux refuser de le servir", "un client est ivre"],
    ["qui etait la samedi soir", "et dimanche", "qui a travaille dimanche dernier"],
    ["j ai un groupe de 30 demain", "j ai assez de monde", "j ai assez de monde demain"],
    // Depuis plusieurs heures : quoi jeter, et non plus la seule consigne de l'appareil.
    ["la chambre froide affiche 9 degres", "depuis ce matin", "je jette tout ce qu il y a dans le frigo"],
  ])("%s, puis %s", (derniere, texte, lue) => {
    expect(relireApresUneRegle(texte, derniere)).toBe(lue);
  });
  it("« et l'autre ? » passe à l'autre adresse", async () => {
    const deux = await makeTenant("Tour65 deux");
    await adresse(deux, "Café Rive", [{ produit: "Thé", famille: "Boissons", qte: "1", ht: "50", ticket: "1" }]);
    await adresse(deux, "Bistrot Gare", [{ produit: "Vin", famille: "Vins", qte: "1", ht: "70", ticket: "1" }]);
    const b = (await poser(deux.ctx, "Le chiffre du Café Rive hier", "Et l'autre ?"))[0]!;
    expect(b.portee).toContain("Bistrot Gare");
    expect(plat(b.texte)).toContain("70,00 € HT");
  });
});
