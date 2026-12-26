/** IA.LTAIR : questions neuves du tour 61 (CA15-97, C15-522 à 535). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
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
let A: Awaited<ReturnType<typeof makeTenant>>;
const dire = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour61");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour61 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("ce que la personne annonce (CA15-97)", () => {
  it.each([
    ["J'ai servi des noix à un allergique", "Un aliment servi à une personne allergique"],
    ["Le poisson a des vers", "Un ver dans le poisson"],
    ["Il reste trop de saumon", "Un produit en trop"],
    ["J'ai trop de tomates", "Un produit en trop"],
    ["La bière est chaude", "Des boissons pas assez fraîches"],
    ["Les prix de metro ont explosé", "Un fournisseur devenu trop cher"],
    ["La clim est en panne", "Un appareil de cuisine en panne"],
    ["Réservation de 20 personnes annulée", "Des clients qui annulent ou ne viennent pas"],
    ["Le chiffre de la caisse est faux", "Des ventes fausses ou absentes"],
    ["Mes ventes ne remontent pas", "Des ventes fausses ou absentes"],
    ["Les clients se plaignent du bruit", "Trop de bruit"],
    ["Un client est coincé dans les toilettes", "Une personne enfermée"],
    ["Mon chef a le covid", "Le covid ou la grippe dans l'équipe"],
    ["Mon second se drogue", "Un salarié ivre ou drogué au travail"],
    ["Personne ne vient ce midi", "Des clients qui annulent ou ne viennent pas"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("l'aliment servi à un allergique donne le 15", async () => {
    expect((await dire("J'ai servi des noix à un allergique")).texte).toContain("le 15 ou le 112");
  });
});

describe("questions neuves (C15-522 à 535)", () => {
  it.each([
    ["Trois clients absents ce soir", "Des clients qui annulent ou ne viennent pas"],
    ["J'ai reçu un chèque sans provision", "Un chèque sans provision"],
    ["Mon apprenti rate les cours", "Un apprenti absent au CFA"],
    ["Un client a cassé un verre, il doit payer ?", "Un client casse quelque chose"],
    ["Les frites ne sont pas croustillantes", "Des frites molles"],
    ["Quel vin proposer avec du poisson ?", "Accorder un vin et un plat"],
    ["Le stagiaire peut-il travailler le dimanche ?", "Un jeune qui travaille le dimanche"],
    ["Je veux ouvrir le dimanche", "Ouvrir un jour ou un service de plus"],
    ["Le chauffe-plat ne chauffe plus", "Un appareil de cuisine en panne"],
    ["Quel jour j'ai le moins de réservations ?", "Réservations par jour de la semaine"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("un produit compté ne donne jamais toutes les ventes", async () => {
    expect((await dire("Combien on a fait de cafés hier ?")).titre).not.toBe("Chiffre d'affaires");
    expect((await dire("Combien on a fait de couverts hier ?")).titre).not.toContain("Ventes : couverts");
  });
  it.each([
    ["Qui a annulé pour demain ?", "Réservations annulées"],
    ["Combien on a fait de plus que l'an dernier en novembre ?", "Chiffre d'affaires"],
    ["Une cliente de 16 ans veut un verre de vin, sa mère est d'accord", "Alcool et client mineur"],
    ["Un voisin se plaint du bruit", "Un voisin se plaint du bruit"],
    ["La caisse est fausse de 50 euros", "La caisse ne tombe pas juste"],
  ])("la réponse d'avant est gardée : %s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("le manque de temps n'est pas une rupture de stock", async () => {
    expect((await dire("Je n'ai plus de temps")).sujet).toBe("a_faire");
  });
  it("le coût d'une fermeture garde le sujet", async () => {
    expect((await dire("Je peux fermer une semaine en janvier ?", "ça me coûterait combien ?")).titre).toBe(
      "Si vous fermez",
    );
  });
  it("les réservations de chaque jour sont comptées sur huit semaines finies", async () => {
    const [site] = await db
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, A.ctx.organizationId));
    const une = (day: string, status: "confirmee" | "annulee") => ({
      organizationId: A.ctx.organizationId,
      establishmentId: site!.id,
      day,
      time: "20:00",
      startsAt: new Date(`${day}T19:00:00Z`),
      endsAt: new Date(`${day}T21:00:00Z`),
      covers: 4,
      name: "Client Fictif",
      status,
      createdBy: A.ctx.userId,
    });
    await db
      .insert(schema.reservations)
      .values([
        une("2026-12-18", "confirmee"),
        une("2026-12-11", "confirmee"),
        une("2026-12-15", "confirmee"),
        une("2026-12-16", "annulee"),
      ]);
    const b = await dire("Quel jour j'ai le plus de réservations ?");
    expect(b.texte).toContain("vendredi (2 réservations), sur 3 réservations");
  });
});
