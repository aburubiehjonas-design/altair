/** IA.LTAIR : tournures de tous les jours, rangement et suites (audit 360°, tour 58, C15-494 à 499, CA15-88 et 89). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireSuite } from "@/lib/ialtair/suites";
import { relireTournure } from "@/lib/ialtair/tournures";
import { constatDit } from "@/lib/ialtair/constats";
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
  A = await makeTenant("Tour58");
  const companyId = (await createCompany(A.ctx, { legalName: "Tour58 SAS" })).id;
  await createEstablishment(A.ctx, { companyId, name: "Café Test" });
});
afterAll(async () => {
  await pool.end();
});

describe("la bonne règle (C15-494 à 496, CA15-88)", () => {
  it.each([
    ["Le fournisseur a livré moins que prévu", "Il manque des produits dans une livraison"],
    ["Est-ce que je peux me payer ce mois-ci ?", "Votre rémunération"],
    ["La carte bleue ne marche plus", "Le terminal de paiement est en panne"],
    ["La caisse et la banque ne tombent pas pareil", "La caisse et la banque ne donnent pas le même montant"],
    ["Il me faut 8000 euros vite", "Trouver de l'argent rapidement"],
    ["Que mettre en haut du frigo ?", "Ranger une chambre froide"],
    ["Il y a un anniversaire ce soir ?", "Un anniversaire en salle"],
    ["L'anniversaire de Yanis", "Anniversaires"],
    ["J'ai reçu un mauvais avis, je réponds quoi ?", "Répondre à un mauvais avis"],
    ["Mon chef part en vacances, je fais comment ?", "Remplacer une personne absente"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
});

describe("un appareil froid, suite (CA15-89)", () => {
  it.each(["Le frigo bip", "La vitrine à desserts est coupée depuis hier", "Les glaces sont toutes molles"])(
    "%s",
    async (question) => {
      expect((await dire(question)).titre).toBe("Un appareil froid à vérifier");
    },
  );
  it.each(["Les glaces se vendent bien ?", "La glace du client a fondu sur la terrasse"])(
    "pas une panne : %s",
    async (question) => {
      expect((await dire(question)).titre).not.toBe("Un appareil froid à vérifier");
    },
  );
});

describe("les tournures (C15-497, C15-498)", () => {
  it.each([
    ["quelle est ma meilleure heure", "a quelle heure j ai le plus de monde"],
    ["mes meilleures heures en novembre", "a quelle heure j ai le plus de monde en novembre"],
    ["mon loyer augmente de 5 % ca change quoi", "si mon loyer augmente de 5 %"],
    ["ma plus grosse depense sans compter les salaires", "ma plus grosse depense hors salaires"],
    ["la chambre froide est a combien", "temperature du chambre froide"],
    ["le stock du congelateur", "mon stock"],
    ["mon loyer de novembre", "mon loyer de novembre"],
    ["reservations du premier janvier", "reservations du 1er janvier"],
    ["faut il que j ouvre le premier janvier", "je dois ouvrir le 1er janvier"],
    ["il me faut combien de personnes en salle samedi soir", "combien de personnes il me faut samedi soir"],
    ["mes clients depensent plus qu avant", "ticket moyen par rapport au mois dernier"],
    ["est ce que je paye trop de loyer", "loyer trop cher en part du ca"],
    ["le comptable me demande les charges de novembre", "les charges de novembre"],
  ])("%s", (dit, lu) => {
    expect(relireTournure(dit)).toBe(lu);
  });
});

describe("la suite garde son sujet (C15-499)", () => {
  const avant = (question: string, sujet: string) =>
    ({ sujets: [sujet], question, derniere: question, quand: "", contre: null, produit: null }) as never;
  it.each([
    ["ca me couterait combien", "je peux embaucher un extra pour samedi", "planning_propose", "combien coute un extra"],
    ["c est trop", "combien d heures yanis a fait", "personnel", "combien d heures maximum par semaine"],
    ["ca me couterait combien", "mon chiffre d hier", "ca", null],
    ["et cette annee", "semaine de noel l an dernier", "ca", "semaine de noel cette annee"],
    ["et cette annee", "mon chiffre l an dernier", "ca", null],
  ])("%s", (texte, question, sujet, attendu) => {
    expect(relireSuite(texte, avant(question, sujet))).toBe(attendu);
  });
});

describe("un problème annoncé passe avant un ancien enregistrement (CA15-91, CA15-92)", () => {
  it.each([
    ["L'huile de friture est noire", "Une huile de friture à changer"],
    ["La friture a un goût de brûlé", "Une huile de friture à changer"],
    ["La hotte est pleine de graisse", "Un endroit sale à nettoyer maintenant"],
    ["Personne n'a nettoyé la chambre froide", "Un endroit sale à nettoyer maintenant"],
    ["Il y a des mouches partout en cuisine", "Un nuisible au restaurant"],
    ["Le lot de saumon est rappelé", "Un produit rappelé"],
    ["Mon compte est à découvert", "Le compte est à découvert"],
    ["Je n'ai plus d'argent sur le compte", "Le compte est à découvert"],
    ["Je n'ai plus de vin", "Un produit est fini"],
    ["On a vendu le dernier poulet", "Un produit est fini"],
    ["Yanis n'est pas venu", "Une personne manque aujourd'hui"],
    ["Mon cuisinier ne vient pas aujourd'hui", "Une personne manque aujourd'hui"],
    ["Le four ne chauffe plus", "Un appareil de cuisine en panne"],
    ["On n'a plus d'eau chaude", "Plus d'eau chaude"],
    ["Coupure d'eau en plein service", "Plus d'eau au restaurant"],
    ["Il n'y a plus de gaz", "Plus de gaz en cuisine"],
    ["Internet est coupé", "Plus d'internet"],
    ["Les toilettes débordent", "Une fuite ou une évacuation bouchée"],
    ["L'alarme incendie sonne", "L'alarme incendie sonne"],
    ["L'extincteur est vide", "Un extincteur hors d'usage"],
    ["La sortie de secours est bloquée", "Une sortie de secours bloquée"],
    ["La livraison de viande est arrivée sans étiquette", "Un produit sans étiquette"],
    ["Le fournisseur réclame une facture impayée", "Une facture impayée vous est réclamée"],
    ["J'ai servi du poulet pas cuit hier", "Un plat à risque a été servi"],
    ["La boîte de conserve est gonflée", "Une conserve ou un emballage gonflé"],
    ["Les moules sont ouvertes avant cuisson", "Des coquillages ouverts"],
    ["Le riz a passé 4 heures sur le comptoir", "Un plat resté trop longtemps tiède"],
    ["La mayonnaise maison d'hier je la garde", "Une préparation aux œufs crus de la veille"],
    ["Le congélo est plein de glace", "Un appareil froid plein de glace"],
    ["Je peux virer quelqu'un qui est en arrêt", "Licencier pendant un arrêt maladie"],
    ["L'assurance est finie", "Un document qui n'est plus valable"],
    ["Le contrat de Yanis est fini", "Le contrat d'un salarié est fini"],
    ["La caisse est fausse de 50 euros", "La caisse ne tombe pas juste"],
    ["La table 4 a annulé", "Une grosse table annulée"],
    ["Je suis enceinte, je peux manger du saumon fumé ?", "Que manger enceinte"],
  ])("%s", async (question, titre) => {
    expect((await dire(question)).titre).toBe(titre);
  });
  it.each([
    ["Combien de vin il me reste ?", "stock"],
    ["Quand l'huile a été changée ?", "haccp"],
    ["Les toilettes ont été nettoyées ?", "haccp"],
    ["Quels produits sont rappelés ?", "haccp"],
    ["Quelles pannes sont en cours ?", "pannes"],
    ["Qui est absent aujourd'hui ?", "absences"],
    ["Est-ce que je suis à découvert ?", "tresorerie"],
    ["J'ai vendu plus de vin que hier", "ca"],
    ["Est-ce que j'ai des documents périmés ?", "documents"],
    ["Il y a des produits rappelés ?", "haccp"],
    ["Dernière panne du four", "pannes"],
  ])("une demande de chiffre reste une demande : %s", async (question, sujet) => {
    expect((await dire(question)).sujet).toBe(sujet);
  });
  it("un plat tenu à 63 °C ou au froid n'est pas à jeter", () => {
    expect(constatDit("le plat est reste a 65 degres 3 heures")).toBeNull();
    expect(constatDit("le riz est reste au frigo toute la nuit")).toBeNull();
    expect(constatDit("le plat est reste a 50 degres 3 heures")?.titre).toBe("Un plat resté trop longtemps tiède");
  });
  it("« sur un an ? » garde le sujet (CA15-90)", () => {
    const avant = { sujets: ["achats"], question: "combien j ai depense en eau", quand: "" } as never;
    expect(relireSuite("sur un an", avant)).toBe("et cette annee");
    expect(relireTournure("l eau a augmente de combien")).toBe(
      "combien j ai depense en eau ce mois ci par rapport au mois dernier",
    );
  });
});
