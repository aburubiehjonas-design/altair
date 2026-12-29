import { setTimeout as attendre } from "node:timers/promises";
import { HELP_GUIDES, prepareHelp, searchHelp } from "@/lib/help";
import { parEtapes } from "@/lib/imports/par-etapes";
import { enClair } from "./cuisine-dictee";
import { deuxProduits, entreesEtSorties, relireFamille } from "./familles";
import { lireQuestion, reconnaitre, sansFautes } from "./intentions";
import { ETAPES } from "./raccourcis";
import { suiteDuRegistre } from "./registres-suite";
import { calculNomme } from "./relance";
import { reponseAuHasard } from "./renvoi";
import { preparerRessemblance } from "./ressemblance";
import { definir } from "./savoir";
import { securiteDite } from "./securite-dites";
import { suiteSecurite } from "./suite-securite";
import { preparerTournures } from "./tournures";
import { dangerDit } from "./urgences";

/** Une question ordinaire : elle passe par toutes les règles, et ne trouve sa réponse qu'à la fin. */
const QUESTION = "combien de factures j ai a payer cette semaine";

/** Chaque règle prépare ses motifs à sa première lecture : elles sont lues une à une, avec une pause entre deux. */
const REGLES: (() => unknown)[] = [
  () => enClair(QUESTION, true),
  () => suiteDuRegistre(QUESTION, QUESTION, false),
  () => suiteSecurite(QUESTION, QUESTION),
  () => securiteDite(QUESTION),
  () => calculNomme(QUESTION),
  () => definir(QUESTION),
  () => deuxProduits(QUESTION),
  () => entreesEtSorties(QUESTION),
  () => relireFamille(QUESTION),
  ...ETAPES.map((etape) => () => etape(QUESTION)),
  () => sansFautes(QUESTION),
  () => reconnaitre(QUESTION),
  () => lireQuestion(QUESTION),
  () => dangerDit(QUESTION),
  () => reponseAuHasard(QUESTION, { sujet: "a_payer", certitude: "sure" }),
  () => searchHelp(QUESTION, HELP_GUIDES, 3),
];

/**
 * Après chaque mise en ligne, la première question posée à IA.LTAIR attendait jusqu'à 2 s la préparation de ses règles, et
 * les autres pages avec elle (C10-160). Tout est préparé ici, sans question, en laissant passer les pages. Aucune donnée lue.
 */
export async function preparerIaltair(pause = 20): Promise<void> {
  await parEtapes(preparerRessemblance(), 3);
  await parEtapes(prepareHelp(), 3);
  await parEtapes(preparerTournures(), 3);
  for (const regle of REGLES) {
    regle();
    await attendre(pause);
  }
}
