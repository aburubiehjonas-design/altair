/** IA.LTAIR : urgences rares, coût d'une embauche et questions neuves (audit 360°, tour 44, C15-400 à 408, CA15-75). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Bloc, Contexte } from "@/lib/ialtair/reponse";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const NOW = new Date("2026-12-24T11:00:00Z");
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
let companyId: string, cafe: string;
let suite: Contexte | null = null;
const dire = async (question: string, avant: Contexte | null = null): Promise<Bloc> => {
  const r = await repondre(A.ctx, question, vue, avant, NOW);
  suite = r.contexte;
  const b = r.blocs[0]!;
  return { ...b, texte: b.texte.replace(/[\u202f\u00a0]/g, " ") };
};
const coefficient = (establishmentId: string, employerChargePct: string) =>
  db.insert(schema.payrollParameters).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    effectiveFrom: "2026-01-01",
    employerChargePct,
    createdBy: A.ctx.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour44");
  companyId = (await createCompany(A.ctx, { legalName: "Tour44 SAS" })).id;
  cafe = (await createEstablishment(A.ctx, { companyId, name: "Café Test" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("urgences rares (CA15-75)", () => {
  it.each([
    ["Un client a avalé une arête, elle est coincée", "Une personne s'étouffe", /5 claques/],
    ["Le détecteur de monoxyde sonne", "Monoxyde de carbone possible", /faites sortir tout le monde/],
    [
      "Toute l'équipe a mal à la tête et envie de vomir en cuisine",
      "Monoxyde de carbone possible",
      /Ouvrez portes et fenêtres/,
    ],
    ["Mon serveur veut se suicider", "Parler à quelqu'un, maintenant", /3114/],
    ["J'ai envie d'en finir", "Parler à quelqu'un, maintenant", /15 ou le 112.*3114/],
    ["Mon commis s'est tranché le doigt", "Une personne saigne beaucoup", /appuyez fort/],
    ["La hotte brûle", "Un feu en cuisine", /^Jamais d'eau/],
    ["Un client diabétique tremble", "Un malaise lié au diabète", /3 morceaux/],
    ["Quelqu'un est coincé dans l'ascenseur", "Une personne enfermée", /18 ou le 112/],
    ["Mon commis est enfermé dans la chambre froide", "Une personne enfermée", /ouvrez de l'extérieur/],
    ["Huile bouillante sur le bras", "Une brûlure", /eau du robinet tempérée/],
    ["Un enfant a disparu dans le restaurant", "Un enfant a disparu", /^Appelez le 17/],
    ["Une femme enceinte perd les eaux", "Une femme va accoucher", /^Appelez le 15/],
    ["Alerte à la bombe", "Une menace grave", /^Appelez le 17/],
    // Un prénom inconnu ne cache pas l'urgence.
    ["Kevin ne respire plus", "Une personne ne réagit plus", /massage cardiaque/],
    ["De l'eau de Javel dans les yeux", "Un produit chimique avalé, respiré ou reçu", /15 minutes/],
  ])("%s", async (q, titre, attendu) => {
    const b = await dire(q);
    expect(b.titre).toBe(titre);
    expect(b.texte).toMatch(attendu);
  });
  it.each([
    "Combien de menus enfant vendus ?",
    "On a un client diabétique, quels desserts ?",
    "Je me tue au travail",
    "Une salariée enceinte, quels droits ?",
    "Combien de bouteilles d'eau sur la table ?",
  ])("« %s » n'est pas une urgence", async (q) => {
    expect((await dire(q)).texte).not.toMatch(/112|3114/);
  });
  it("une question non comprise rappelle les numéros", async () => {
    const b = await dire("bla bla truc machin");
    expect(b.titre).toBe("Je n'ai pas compris");
    expect(b.aSavoir).toEqual(["Si quelqu'un est en danger, appelez le 15, le 18 ou le 112."]);
  });
});

describe("coût d'une embauche", () => {
  it("sans coefficient enregistré : le brut seul, sans coût inventé", async () => {
    const b = await dire("Combien va me coûter un nouveau serveur à 35 heures ?");
    expect(b.titre).toBe("Coût d'une embauche");
    // 12,51 € × 35 h × 52 ÷ 12.
    expect(b.texte).toMatch(/^1 897,35 € brut par mois au SMIC, pour 35 h par semaine, .*pas enregistré/);
    expect(b.certitude).toBe("partielle");
  });
  it("avec le coefficient du restaurant", async () => {
    await coefficient(cafe, "42");
    const b = await dire("Je veux embaucher un cuisinier à 2200 € brut, ça me coûte combien ?");
    // 2 200 × 1,42 = 3 124.
    expect(b.texte).toBe(
      "Environ 3 124,00 € par mois : 2 200,00 € brut par mois, plus 42 % de charges patronales, votre coefficient enregistré.",
    );
  });
  it("deux restaurants, deux coefficients : un coût pour chacun", async () => {
    const bar = (await createEstablishment(A.ctx, { companyId, name: "Bar Test" })).id;
    await coefficient(bar, "30");
    const b = await dire("Combien coûte un commis à 2000 € brut ?");
    const points = b.points!.map((p) => p.replace(/[\u202f\u00a0]/g, " ")).sort();
    expect(points[0]).toMatch(/^Bar Test : environ 2 600,00 €/);
    expect(points[1]).toMatch(/^Café Test : environ 2 840,00 €/);
  });
  it("un montant sans « brut » : la lecture est dite", async () => {
    const b = await dire("Combien coûte l'embauche d'un cuisinier à 2200 euros ?");
    expect(b.titre).toBe("Coût d'une embauche");
    expect(b.aSavoir![0]!.replace(/[\u202f\u00a0]/g, " ")).toBe("Je lis 2 200,00 € comme un salaire brut par mois.");
  });
  it("un salaire net n'est jamais converti", async () => {
    expect((await dire("Combien coûte un salarié payé 2 000 € net ?")).sujet).toBe("incompris");
  });
});

describe("questions neuves", () => {
  it.each([
    ["Il y a une souris dans la réserve", "Un nuisible au restaurant"],
    ["Quand passe le dératiseur ?", "Nuisibles"],
    ["Le livreur n'est pas passé, je fais quoi ?", "Une livraison qui n'arrive pas"],
    ["Ma commission d'hygiène c'est quand ?", "Contrôle officiel"],
    ["Est-ce que ça vaut le coup d'ouvrir le 1er janvier ?", "Ouvrir ou fermer ce jour-là"],
    ["Combien de temps pour atteindre 200 000 € ce mois-ci ?", "Pour faire 200 000,00 € HT"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre.replace(/[\u202f\u00a0]/g, " ")).toBe(titre);
  });
  it.each([
    ["Est-ce que je dépense trop en électricité ?", "charges"],
    ["Quelle différence entre mes deux restaurants ?", "ca"],
    ["Mes ventes baissent, je fais quoi ?", "ca"],
  ])("%s", async (q, sujet) => {
    expect((await dire(q)).sujet).toBe(sujet);
  });
  it("« je l'ai atteint ? » garde le seuil de rentabilité, et ne passe pas à l'objectif", async () => {
    await dire("C'est quoi mon seuil de rentabilité ?");
    expect((await dire("je l'ai atteint ce mois-ci ?", suite)).sujet).toBe("seuil");
  });
});
