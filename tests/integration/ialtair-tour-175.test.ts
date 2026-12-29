/** IA.LTAIR : tour 175, les grandes décisions du patron. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import type { Contexte } from "@/lib/ialtair/reponse";
import { relireApresUneRegle } from "@/lib/ialtair/suites";
import { reposer } from "@/lib/ialtair/tournures";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { repondre, type Vue } from "@/lib/services/steering/ialtair";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue: Vue = {
  view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
  isDemo: false,
  guides: async () => HELP_GUIDES,
};
let T: Awaited<ReturnType<typeof makeTenant>>;
const poser = async (...questions: string[]) => {
  let avant: Contexte | null = null;
  let r!: Awaited<ReturnType<typeof repondre>>;
  for (const q of questions) {
    r = await repondre(T.ctx, q, vue, avant, new Date("2026-12-24T11:00:00Z"));
    avant = r.contexte;
  }
  return r.blocs;
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("ialtair-175");
  const companyId = (await createCompany(T.ctx, { legalName: "Tour SAS" })).id;
  await createEstablishment(T.ctx, { companyId, name: "Café Rive" });
});
afterAll(() => pool.end());

describe("IA.LTAIR, tour 175 : les grandes décisions", () => {
  it.each([
    [["J'ai 50 000 euros de côté, j'en fais quoi ?"], "De l'argent d'avance"],
    [["J'ai trop d'argent sur le compte, que faire ?"], "De l'argent d'avance"],
    [["Combien vaut mon restaurant ?", "et si je vends ?"], "Vendre votre restaurant"],
    [["Je veux rénover la salle pour 20 000 euros", "je l'amortis comment ?"], "Des travaux sur plusieurs années"],
    [["Est-ce que je suis trop cher ?"], "Vos prix sont-ils trop hauts ?"],
    [["Où est-ce que je perds de l'argent ?", "et comment j'arrête ça ?"], "Arrêter une perte"],
    [["Louer ou acheter mes murs ?"], "Acheter ou louer vos murs"],
    [["Un investisseur veut entrer dans mon restaurant"], "Un investisseur dans votre restaurant"],
    [["Je veux ouvrir une franchise"], "Se lancer en franchise"],
    [["Je pense arrêter le restaurant"], "Arrêter le restaurant"],
    [["Je suis fatigué je veux tout arrêter"], "Quand c'est trop"],
    [["Je veux prendre un mois de vacances"], "Préparer votre absence"],
    [["Je veux prendre un mois de vacances", "qui gère pendant ce temps ?"], "Préparer votre absence"],
    [["Est-ce que je passe trop de temps au restaurant ?"], "Vos heures de patron"],
    [["Si j'augmente tous mes prix d'un euro ?"], "Un euro de plus partout"],
    [["Comment doubler mon chiffre d'affaires ?"], "Vendre plus"],
    [["Quel est mon point fort ?"], "Vos points forts"],
    [["Note mon restaurant sur 10"], "Une note pour le restaurant"],
    [["Je suis en retard sur mes charges sociales", "je peux demander un délai ?"], "Un délai pour vos cotisations"],
    [["Le comptable me coûte trop cher"], "Changer de comptable"],
    [["Est-ce que mon restaurant est en danger ?"], "Votre restaurant est-il en danger ?"],
    [["Est-ce que je peux offrir le café à tout le monde ?"], "Offrir le café"],
    [["Je veux passer en self service"], "Passer en self-service"],
    [["Je veux acheter le local d'à côté"], "Agrandir le restaurant"],
    [["Mon fils veut reprendre le restaurant"], "Transmettre le restaurant"],
    [["Je veux mettre mon restaurant en gérance"], "Mettre le restaurant en gérance"],
    [["Est-ce le bon moment pour investir ?"], "Le bon moment pour investir"],
    [["J'ai une dette de 30 000 euros, je fais comment ?"], "Rembourser une dette"],
    [["Est-ce que j'ai besoin d'un deuxième cuisinier ?"], "Une personne de plus en cuisine ?"],
    [["Je veux changer le concept du restaurant"], "Changer de concept"],
    [["Mon restaurant ne marche plus"], "Quand le restaurant marche moins bien"],
    [["Je veux supprimer le service du midi"], "Arrêter un service"],
    [["Faut-il accepter les groupes ?"], "Accepter les groupes"],
    [["Je veux vendre mes sauces en bocal"], "Vendre vos produits en bocal"],
    [["Est-ce que je dois faire de la publicité ?", "combien je mets par mois ?"], "Faire de la publicité"],
    [["Est-ce que je survivrais à un nouveau confinement ?"], "Tenir une fermeture imposée"],
    [["Est-ce que je suis bien assuré ?"], "Vérifier vos assurances"],
    [["Je veux m'associer avec un ami"], "S'associer avec quelqu'un"],
    [["On me propose de racheter mon resto 200 000 euros", "c'est un bon prix ?"], "On vous propose de racheter"],
    [["Je veux faire crédit à un client"], "Un client veut payer plus tard ou en plusieurs fois"],
    [["Mes amis mangent gratuitement, c'est grave ?"], "Des proches qui ne paient pas"],
    [["Un food truck, bonne idée ?"], "Se lancer avec un food truck"],
  ] as [string[], string][])("%j", async (questions, titre) => {
    expect((await poser(...questions))[0]!.titre).toBe(titre);
  });

  it.each([
    ["combien de fois un client revient", "les clients fideles"],
    ["combien de personnes pour ouvrir le dimanche", "combien de salaries faut il le dimanche"],
    ["dix clients de plus par jour ca rapporte combien", "si j ai 10 couverts de plus par jour"],
    ["combien me rapporterait dix couverts de plus par jour", "si j ai 10 couverts de plus par jour"],
    ["j ai perdu des clients cette annee", "combien de couverts cette annee par rapport a l an dernier"],
    ["quel est le mois ou je gagne le moins", "mois le moins rentable"],
    ["qu est ce qui me coute le plus cher apres les salaires", "charges hors salaires"],
    ["combien d argent dort dans ma reserve", "combien vaut mon stock"],
    ["mon chiffre baisse depuis deux mois que faire", "ca de ce mois par rapport au mois dernier a la meme date"],
    ["il me faut combien de clients par jour", "combien de couverts par jour pour ne pas perdre d argent"],
  ])("%s : %s", (q, attendu) => expect(reposer(q)).toBe(attendu));

  it("garde le sujet et le montant à la question suivante", () => {
    expect(relireApresUneRegle("et celle des desserts", "quelle est la part des boissons dans mon ca")).toBe(
      "part des desserts dans le ca",
    );
    expect(relireApresUneRegle("en combien de temps c est rentable", "je veux renover la salle pour 20000 euros")).toBe(
      "combien de temps pour rentabiliser un investissement de 20000 euros",
    );
  });
});
