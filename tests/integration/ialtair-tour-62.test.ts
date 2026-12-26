/** IA.LTAIR : questions neuves du tour 62 (CA15-98, C15-536 à 550). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { toDecimal } from "@/lib/finance";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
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
        rowHash: `tour62-${n}`,
      })),
    );
  }
  return establishmentId;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour62");
  await adresse(A, "Café Test");
  V = await makeTenant("Tour62 ventes");
  await adresse(V, "Bistrot Ventes", [
    { produit: "Café", famille: "Boissons chaudes", qte: "10", ht: "100", ticket: "1", serveur: "Alix" },
    { produit: "Thé", famille: "Boissons chaudes", qte: "4", ht: "100", ticket: "2", serveur: "Noa" },
    { produit: "Tarte au citron", famille: "Desserts", qte: "20", ht: "200", ticket: "2", serveur: "Noa" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("ventes par serveur (CA15-98)", () => {
  it.each([
    ["Ventes par serveur", "Le plus de ventes : Noa, 300,00 € HT"],
    ["Quel serveur fait le plus de chiffre ?", "Le plus de ventes : Noa, 300,00 € HT"],
    ["Qui a vendu le moins cette semaine ?", "Le moins de ventes : Alix, 100,00 € HT"],
    ["Quel serveur a le meilleur ticket moyen ?", "Ticket moyen TTC, le plus haut : Noa, 300,00 €"],
  ])("%s", async (question, texte) => {
    const b = (await poser(V.ctx, question))[0]!;
    expect(b.titre).toBe("Ventes par serveur");
    expect(b.texte.replace(/[\u00a0\u202f]/g, " ")).toContain(texte);
    expect(b.certitude).not.toBe("sure");
  });
  it("dit qu'un produit n'est pas détaillé par serveur", async () => {
    expect((await poser(V.ctx, "Qui vend le plus de desserts ?"))[0]!.texte).toContain("pas le détail d'un produit");
  });
  it("garde la période demandée", async () => {
    const b = (await poser(V.ctx, "Quel serveur a fait le plus de chiffre hier ?"))[0]!;
    expect(b.portee).toContain("23 décembre");
  });
  it("sans nom dans la caisse, le dit au lieu d'inventer", async () => {
    const b = await dire("Ventes par serveur");
    expect(b.certitude).toBe("absente");
    expect(b.texte).toContain("ne disent pas qui a servi");
  });
  it.each(["team.view", "sales.view"])("sans le droit %s, aucun nom ni montant", async (droit) => {
    const permissions = new Set(PERMISSIONS.filter((p) => p !== droit && hasPermission(V.ctx, p)));
    const vu = JSON.stringify(await poser({ ...V.ctx, role: "staff", permissions } as Ctx, "Ventes par serveur"));
    expect(vu).not.toMatch(/Noa|Alix|300,00/);
  });
});

describe("plusieurs produits et part d'une famille (CA15-98)", () => {
  it.each(["Combien de cafés hier ?", "Combien de cafés le 23 décembre ?"])("%s", async (question) => {
    expect((await poser(V.ctx, question))[0]!.texte).toContain("10 vendus");
  });
  it("répond pour chaque produit nommé", async () => {
    const b = await poser(V.ctx, "Combien de cafés et de thés le 23 décembre ?");
    expect(b.map((x) => x.texte).join(" ")).toMatch(/10 vendus.*4 vendus/);
  });
  it.each(["Part des desserts dans les ventes", "Quel pourcentage de mes ventes vient des desserts ?"])(
    "%s",
    async (question) => {
      expect((await poser(V.ctx, question))[0]!.texte).toMatch(/^50 % du CA HT/);
    },
  );
});

describe("effectif par contrat (CA15-98)", () => {
  it.each([
    "Nombre de salariés en CDI",
    "Nombre d'apprentis",
    "Combien d'apprentis",
    "Combien de personnes en apprentissage",
    "Combien de salariés sont en CDD ?",
  ])("%s", async (question) => {
    expect((await dire(question)).titre).toBe("Effectif");
  });
});

describe("règles du métier", () => {
  it.each([
    ["Je peux embaucher un mineur ?", "Embaucher un mineur"],
    ["Mon loyer augmente en janvier", "Le loyer du restaurant augmente"],
    ["Je veux changer de fournisseur de viande", "Changer de fournisseur"],
    ["Un inspecteur du travail est passé", "Après une visite de l'inspection du travail"],
    ["On manque de couverts en salle", "Il manque de la vaisselle"],
    ["Je veux baisser le prix du menu à 15 euros", "Changer un prix de la carte"],
    ["Mon chiffre d'hier est bizarre", "Des ventes fausses ou absentes"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("sans fournisseur, ne cache pas que l'heure limite manque", async () => {
    expect((await dire("Quel jour je dois faire les commandes ?")).certitude).toBe("absente");
  });
  it("garde le sujet quand l'âge arrive ensuite", async () => {
    expect((await dire("Je peux embaucher mon fils ?", "il a 15 ans")).titre).toBe("Embaucher un mineur");
  });
});
