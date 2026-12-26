/** IA.LTAIR : questions neuves du tour 63 (CA15-99, C15-551 à 570). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { toDecimal } from "@/lib/finance";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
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
        rowHash: `tour63-${n}`,
      })),
    );
  }
  return establishmentId;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour63");
  await adresse(A, "Café Test");
  V = await makeTenant("Tour63 ventes");
  await adresse(V, "Bistrot Ventes", [
    { produit: "Café", famille: "Boissons chaudes", qte: "10", ht: "100", ticket: "1", serveur: "Alix" },
    { produit: "Thé", famille: "Boissons chaudes", qte: "4", ht: "100", ticket: "2", serveur: "Noa" },
    { produit: "Tarte au citron", famille: "Desserts", qte: "20", ht: "200", ticket: "2", serveur: "Noa" },
    { produit: "Vin", famille: "Vins", qte: "5", ht: "100", ticket: "3" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

const plat = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("ventes d'une personne (CA15-99)", () => {
  it.each([
    "Qui a fait le plus gros chiffre en décembre ?",
    "Classement des serveurs cette semaine",
    "Quel serveur fait le plus de chiffre ?",
  ])("%s", async (question) => {
    const b = (await poser(V.ctx, question))[0]!;
    expect(b.titre).toBe("Ventes par serveur");
    expect(plat(b.texte)).toContain("Noa, 300,00 € HT");
  });
  it("dit la part des ventes sans nom de serveur", async () => {
    expect((await poser(V.ctx, "Ventes par serveur"))[0]!.texte).toContain(
      "20 % des ventes de la période n'ont pas de nom",
    );
  });
  it("avec un seul nom connu, ne classe pas", async () => {
    const seul = await makeTenant("Tour63 seul");
    await adresse(seul, "Un Nom", [
      { produit: "Thé", famille: "Boissons", qte: "1", ht: "50", ticket: "1", serveur: "Noa" },
      { produit: "Thé", famille: "Boissons", qte: "1", ht: "50", ticket: "2" },
    ]);
    expect((await poser(seul.ctx, "Qui a vendu le moins ?"))[0]!.texte).toContain("Un seul nom de serveur");
  });
  it("la plonge n'est pas classée avec les serveurs", async () => {
    expect((await poser(V.ctx, "Le plongeur est rentable ?"))[0]!.titre).toBe("Ce que rapporte un poste");
  });
  it.each([
    ["Nombre de cafés le 23 décembre", "10 vendus"],
    ["Part des desserts en décembre", "40 % du CA HT"],
  ])("%s", async (question, texte) => {
    expect((await poser(V.ctx, question))[0]!.texte).toContain(texte);
  });
});

describe("ce que la personne annonce ou demande", () => {
  it.each([
    ["Un serveur a fait tomber un plateau brûlant sur un client", "Une brûlure"],
    ["J'ai renversé un café sur un client", "Une brûlure"],
    ["Un serveur a renversé du vin sur une cliente", "Un client taché pendant le service"],
    ["J'ai un contrôle de l'hygiène demain matin", "Lors d'un contrôle d'hygiène"],
    ["J'ai perdu le ticket de caisse d'un client", "Redonner un ticket à un client"],
    ["Un touriste veut payer en dollars", "Un paiement en espèces à refuser ou non"],
    ["Je peux refuser les billets de 500 ?", "Un paiement en espèces à refuser ou non"],
    ["La musique au restaurant c'est payant ?", "Musique dans la salle"],
    ["Mon associé veut partir", "Un associé qui part ou un désaccord"],
    ["Le stagiaire peut utiliser la trancheuse ?", "Un apprenti ou un stagiaire et une machine"],
    ["Mon apprenti peut servir de l'alcool ?", "Mineur et alcool"],
    ["Un client veut emporter ses restes", "Un client veut emporter ses restes"],
    ["Combien de terrasse je paie à la mairie ?", "Le prix de la terrasse sur le trottoir"],
    ["Un salarié filme en cuisine", "Un salarié filme au travail"],
    ["Mon extra n'a pas de papiers", "Un salarié sans autorisation de travail"],
    ["La carte bancaire d'un client est refusée", "La carte d'un client est refusée"],
    ["J'ai deux serveurs en congé la même semaine", "Des congés demandés en même temps"],
    ["J'ai le droit de fermer un jour férié sans payer ?", "Fermer un jour férié et payer l'équipe"],
    ["Combien de clients sont venus grâce à Google ?", "D'où viennent vos clients"],
    ["Un client allergique aux arachides arrive ce soir", "Un client allergique"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("un mineur ne sert toujours pas d'alcool", async () => {
    expect((await dire("Mon apprenti peut servir de l'alcool ?")).texte).toMatch(/^Non, pas avant 18 ans/);
  });
});

describe("« cb » : combien, ou la carte", () => {
  it.each([
    ["cb on a fait hier", "combien on a fait hier"],
    ["la cb d'un client", "la carte bancaire d un client"],
    ["la carte bancaire d'un client", "la carte bancaire d un client"],
    ["combien de cb hier", "combien de carte bancaire hier"],
  ])("%s", (ecrit, lu) => {
    expect(normaliser(ecrit)).toBe(lu);
  });
});
