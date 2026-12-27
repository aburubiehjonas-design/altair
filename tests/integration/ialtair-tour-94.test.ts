/** IA.LTAIR : questions neuves du tour 94 (C15-1245 à 1272). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addDaysIso } from "@/lib/reports/period";
import { createExpense } from "@/lib/services/finance/expenses";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
type Locataire = Awaited<ReturnType<typeof makeTenant>>;
let T: Locataire;
let establishmentId: string;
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
      rowHash: `tour94-${nom}-${n}`,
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
  T = await makeTenant("tour94");
  establishmentId = await adresse(T, "Bistrot Essai", ventes);
});
afterAll(async () => {
  await pool.end();
});

describe("tour 94", () => {
  it.each([
    ["Il y a un bug dans le planning", "Un problème dans ALTAIR"],
    ["Comment écrire une annonce pour un serveur ?", "Écrire une offre d'emploi"],
    ["Rédige une annonce pour recruter un serveur", "Écrire un texte"],
    ["Je peux négocier mon loyer ?", "Négocier le loyer"],
    ["On a cassé une vitre", "Une vitre cassée"],
    ["Je peux refuser une livraison ?", "Refuser une livraison"],
    ["Y a-t-il eu un produit refusé à la livraison ce mois-ci ?", "Livraisons refusées"],
    ["Quelle quantité de pain commander pour samedi ?", "Quantité à prévoir"],
    ["Combien de desserts pour 100 clients ?", "Pour 100 clients : desserts"],
    ["Une assiette est tombée, je la compte ?", "Noter une perte ou une casse"],
    ["Comment refuser une réservation ?", "Refuser une réservation"],
    ["Le fournisseur s'est trompé de facture", "Une facture qui ne correspond pas"],
    ["Combien de temps avant que je sois rentable ?", "Seuil de rentabilité"],
    ["Est-ce que je suis dans les clous côté hygiène ?", "HACCP aujourd'hui"],
    ["Il faut que je déclare quoi en janvier ?", "Prochaines dates à payer"],
    ["Qui arrive demain matin ?", "Qui travaille"],
  ])("« %s » : %s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });

  it("donne l'équipe du prochain jour férié, et non celle du jour", async () => {
    expect((await dire("Qui travaille le prochain jour férié ?")).portee).toContain("25 décembre 2026");
  });

  it.each([
    [["Le lave-vaisselle fuit", "je peux continuer le service ?"], "Une fuite d'eau"],
    [["Lou veut démissionner", "combien je lui dois ?"], "Quand un salarié part"],
    [["Je veux recruter un commis", "à quel salaire ?"], "SMIC"],
    [["Je veux recruter un commis", "je mets quoi dans l'annonce ?"], "Écrire une offre d'emploi"],
    [["Un livreur est arrivé avec 2 heures de retard", "je peux refuser la livraison ?"], "Refuser une livraison"],
    [["Mon chef est malade", "je le remplace par qui ?"], "Qui ne travaille pas"],
    [["Combien de temps garder une sauce maison ?", "et au congélateur ?"], "Conserver un produit"],
    [["Le client veut une facture", "avec la TVA ?"], "Les mentions d'une facture à une entreprise"],
    [["Je peux payer un extra en espèces ?", "et le déclarer ?"], "DPAE"],
    [["Mes ventes baissent", "que faire ?"], "Vendre plus"],
    [["Quelle heure est la plus chargée ?", "et la plus vide ?"], "Ventes par heure"],
    [["On a trop de réservations ce soir", "je peux en refuser ?"], "Refuser une réservation"],
    [["Est-ce que je suis dans les clous côté hygiène ?", "il manque quoi ?"], "HACCP aujourd'hui"],
    [["Fais-moi un planning pour la semaine prochaine", "avec moins de monde"], "Alléger un planning"],
  ] as const)("garde le sujet : %j", async (questions, titre) => {
    expect((await dire(...questions)).titre).toBe(titre);
  });

  it("compare les deux jours quand on demande la différence", async () => {
    const ca = await dire("Le CA de samedi", "et dimanche ?", "la différence ?");
    expect(ca.texte).toContain("par rapport au");
    const resultat = ["Combien j'ai gagné samedi ?", "et dimanche ?", "la différence ?"];
    // Un petit loyer : sans aucune charge connue, il n'y a pas de résultat à comparer (C19-352).
    await createExpense(T.ctx, {
      establishmentId,
      category: "rent",
      label: "Loyer fictif",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-31",
      amountHt: "31",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    } as never);
    expect((await dire(...resultat)).texte).toContain("par rapport au samedi 19/12/2026");
    // Trop peu d'achats notés le samedi : le résultat ne se compare plus, c'est dit en premier.
    await createExpense(T.ctx, {
      establishmentId,
      category: "food",
      label: "Achat fictif",
      periodStart: "2026-12-19",
      periodEnd: "2026-12-19",
      amountHt: "10",
      vatRate: "0",
      dataStatus: "real_unvalidated",
    } as never);
    const incomplet = await dire(...resultat);
    expect(incomplet.certitude).toBe("partielle");
    expect(incomplet.texte).toMatch(/^Je ne compare pas au samedi/);
  });

  it("garde le service nommé quand on demande la différence", async () => {
    expect((await dire("Mes ventes hier soir", "et avant-hier ?", "la différence ?")).titre).toBe("Ventes : le soir");
  });

  it("chiffre le jour demandé, et non toute la semaine", async () => {
    expect((await dire("Qui travaille samedi ?", "combien ça coûte ?")).portee).toContain("26 décembre 2026");
    expect((await dire("Qui travaille samedi ?", "combien ça coûte ?")).portee).not.toContain(" au ");
  });

  it("explique le bilan d'hygiène seul", async () => {
    expect((await poser("Bilan HACCP")).map((b) => b.sujet)).toEqual(["haccp"]);
  });
});
