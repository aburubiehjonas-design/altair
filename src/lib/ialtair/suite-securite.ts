/**
 * Suites d'une question de sécurité (IA.LTAIR, audit 360°, chantier 06, tour 151, C06-357) : « et la hotte ? » après les contrôles en
 * retard, « et s'il est allergique ? » après une piqûre. Seules, ces phrases donnaient les charges, les couverts ou rien. La question
 * est réécrite en entier, puis lue comme les autres. Règles pures, textes déjà normalisés.
 */
import { controlesDemandes } from "./controles";
import { mots } from "./regles-dites";

const CONTROLE =
  /^(?:et )?(?:(?:pour|de|du|a) )?((?:l |la |le |les |mes |mon |ma )?(?:extincteurs?|hottes?|conduits?|electricite|gaz|alarme(?: incendie)?|eclairage de secours|defibrillateur|trousse de secours|commission de securite|exercice d evacuation))(?: (?:c est|ca date de) quand)?$/;
const APPAREIL =
  /(?<= |^)(?:le |la |l |mon |ma |notre )(four|frigo|friteuse|hotte|lave vaisselle|lave verres|congelateur|chambre froide|machine a cafe|plancha|grill|piano|climatisation|clim)(?= )(?=.* (?:panne|marche|fonctionne|chauffe|casse|refroidit))/;
const DECOR = /^et (?:un |une |des |le |la |les |mon |mes )?(sapin|guirlandes?|flambage|decorations?|bougies?)$/;

/** [question d'avant, suite, question entière] : la première paire qui convient. */
const SUITES: readonly (readonly [avant: RegExp, suite: RegExp, entiere: string])[] = [
  [
    mots("guepes?|abeilles?|frelons?|bourdons?"),
    mots("allergiques?|allergie|respire mal|malaise"),
    "un client fait un choc allergique",
  ],
  [
    mots("secouristes?|sst"),
    mots("valables?|validite|(?:quand|faut il) (?:\\w+ ){0,2}(?:refaire|renouveler)|c est valable|ca dure"),
    "quand refaire la formation secouriste",
  ],
  [
    mots("(?:issues?|sorties?|portes?) de secours"),
    mots(
      "(?:garder|recevoir|accueillir|servir) (?:\\w+ ){0,2}(?:clients?|monde|gens)|rester ouverts?|ouvrir quand meme",
    ),
    "une issue de secours est bloquee",
  ],
  [
    mots("alarmes?"),
    mots("fausses? (?:alertes?|alarmes?)|pour rien|declenchee? toute? seule?"),
    "fausse alarme incendie que faire",
  ],
  [
    mots("(?:sent|odeur|fuite) (?:\\w+ )?(?:de |le |du )?gaz"),
    mots("et maintenant|et apres|ensuite|ferme|coupe|rouvrir|rallumer"),
    "ca sent le gaz",
  ],
  [
    mots("document unique|duerp"),
    /^comment (?:je |on )?(?:le |la )?(?:mets?|mettre|fais|fait|faire|modifie|modifier|publie|publier|remplis|remplir)(?= |$)/,
    "comment faire le document unique",
  ],
];

/** « la hotte » devient « de la hotte », « les extincteurs » « des extincteurs ». */
const entier = (objet: string) =>
  /^(?:l |la |mes |mon |ma )/.test(objet)
    ? `de ${objet}`
    : objet.replace(/^(?:le |les )?/, (a) => (a === "le " ? "du " : a === "les " ? "des " : "de "));

/** La question entière que cette suite veut dire, ou `null` si elle se lit seule ou parle d'autre chose. */
export function suiteSecurite(texte: string, avant: string | null | undefined): string | null {
  if (!avant || texte.split(" ").length > 9) return null;
  const controle = CONTROLE.exec(texte)?.[1];
  if (controle) return controlesDemandes(avant) ? `quand refaire le controle ${entier(controle)}` : null;
  const decor = DECOR.exec(texte)?.[1];
  if (decor && mots("bougies?|sapin|guirlandes?|flambage|decorations?").test(avant))
    return `puis je mettre ${decor} en salle`;
  const appareil = APPAREIL.exec(avant)?.[1];
  if (appareil && /^(?:et )?(?:il |elle )?(?:est (?:il |elle |encore )*)?(?:encore )?sous garantie$/.test(texte))
    return `la garantie du ${appareil}`;
  const entiere = SUITES.find(([a, s]) => a.test(avant) && s.test(texte))?.[2] ?? null;
  // Déjà écrite en entier : la relire tournerait en rond.
  return entiere === texte ? null : entiere;
}
