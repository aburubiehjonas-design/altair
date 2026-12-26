/** IA.LTAIR : degré annoncé pour hier, fête un an plus tôt, conseils de caisse et d'équipe (audit 360°, tour 53, C15-468 à 474). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { temperatureConseillee } from "@/lib/ialtair/froid";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const AUJOURDHUI = "2026-12-24";
const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let A: Awaited<ReturnType<typeof makeTenant>>;
/** Pose les questions l'une après l'autre dans la même conversation ; rend la dernière réponse. */
const dire = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(A.ctx, q, vue, avant, new Date(`${AUJOURDHUI}T11:00:00Z`));
    avant = r.contexte;
  }
  return r.blocs[0]!;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour53");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour53 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("un degré annoncé, même pour hier (C15-468)", () => {
  it.each(["le frigo etait a 9 hier soir", "le frigo etait a 9 degres hier", "le frigo a 9 ce matin", "frigo a 9"])(
    "hors limite : %s",
    (question) => {
      expect(temperatureConseillee(question)?.texte).toMatch(/hors limite/);
    },
  );
  it.each(["le frigo etait a combien hier soir", "frigo a 9h", "releve du frigo a 9h hier soir"])(
    "pas un degré : %s",
    (question) => {
      expect(temperatureConseillee(question)?.texte ?? "").not.toMatch(/hors limite/);
    },
  );
});

describe("une fête, puis l'année d'avant (C15-469)", () => {
  const suite = (derniere: string, quand: string) =>
    relireSuite("et l annee d avant", { sujets: ["ca"], question: "ca", quand, derniere, contre: null } as never);
  it("garde la fête, dont la date change", () => {
    expect(suite("le ca de la fete des meres", "le 31/05/2026")).toBe("le ca de la fete des meres 2025");
  });
  it("laisse les autres dates à leur lecture", () => {
    expect(suite("ca de noel", "le 25/12/2025")).toBeNull();
  });
});

describe("le bon sujet (C15-470)", () => {
  it.each([
    ["J'ai vendu combien de bouteilles de champagne en novembre ?", "ca"],
    ["Combien de bouteilles de rouge il reste ?", "stock"],
    ["Quelle est ma plus grosse dépense hors salaires ?", "charges"],
    ["Est-ce que je tiens jusqu'à mars ?", "tresorerie"],
    ["Je veux gagner 5000 par mois", "seuil"],
    ["Est-ce que j'ai assez de couverts pour vivre ?", "seuil"],
    ["On tient combien de mois ?", "tresorerie"],
    ["Est-ce que le lundi vaut le coup ?", "ventes_detail"],
    ["Qui travaille le plus le week-end ?", "absences"],
    ["Le client de 20h vient avec combien de personnes ?", "reservations"],
  ])("%s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
});

describe("les conseils du métier (C15-471 à 473)", () => {
  it.each([
    ["Yanis veut changer de jour avec Sacha", "Deux salariés échangent leurs jours"],
    ["Je veux augmenter Alex de 100 euros", "Le coût d'une augmentation"],
    ["Combien j'ai retiré de la caisse ?", "Les espèces retirées de la caisse"],
    ["La différence entre la caisse et la banque", "La caisse et la banque ne donnent pas le même montant"],
    ["Mon assurance couvre un dégât des eaux ?", "Ce que couvre votre assurance"],
    ["Le comptable me demande le grand livre", "Un document de comptabilité"],
    ["J'ai besoin de 10000 euros vite", "Trouver de l'argent rapidement"],
    ["Quel plat augmenter en premier ?", "Quel prix augmenter en premier"],
    ["Je dois déclarer un extra ?", "DPAE"],
    ["Le personnel mange gratuitement, ça me coûte combien ?", "Repas du personnel"],
    ["Un cheveu dans l'assiette, je fais quoi ?", "Un client a trouvé quelque chose dans son plat"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it("augmenter un prix n'est pas augmenter une personne", async () => {
    expect((await dire("Je veux augmenter le café de 10 %")).titre).not.toBe("Le coût d'une augmentation");
  });
});

describe("des jours ouverts, puis un autre mois (C15-474)", () => {
  it("garde le compte", () => {
    const suite = relireSuite("et en octobre", {
      sujets: ["ventes_detail"],
      question: "ventes",
      quand: "novembre",
      derniere: "combien de jours j ai ete ouvert en novembre",
      contre: null,
    } as never);
    expect(suite).toBe("combien de jours ouverts en octobre");
  });
});

describe("vomir ou tousser après un aliment allergène (CA15-83)", () => {
  it.each([
    "Ma nièce a vomi et tousse après les cacahuètes",
    "La dame a mangé des noix et vomit",
    "Elle a mangé du crabe et elle respire mal",
    "Mon fils tousse beaucoup depuis qu'il a mangé du sésame",
  ])("%s", async (q) => {
    expect((await dire(q)).titre).toBe("Une réaction allergique");
  });
  it.each([
    ["Un client s'étouffe avec une cacahuète", "Une personne s'étouffe"],
    ["Un client s'étouffe après les noisettes", "Une personne s'étouffe"],
    ["3 clients ont vomi après les huîtres", "Un client a été malade"],
    ["Le lait a tourné", "Un produit douteux"],
    ["Le cuisinier tousse, il peut travailler ?", "Un salarié malade en cuisine"],
    ["Le serveur a la gastro, je peux le faire venir ?", "Un salarié malade en cuisine"],
  ])("%s", async (q, titre) => {
    expect((await dire(q)).titre).toBe(titre);
  });
});
