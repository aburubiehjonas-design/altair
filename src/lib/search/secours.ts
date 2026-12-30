/**
 * « Samu », « étouffement », « le feu » tapés dans la recherche : la consigne et le numéro d'abord, avant toute page
 * (C08-272). Le danger est reconnu par les règles d'IA.LTAIR ; ici, seulement les mots seuls qu'on tape dans une case de
 * recherche et qui ne forment pas une phrase. Règles pures.
 */
import { normaliser } from "@/lib/ialtair/texte";
import { dangerDit, petitAccident } from "@/lib/ialtair/urgences";
import { autreLangue } from "@/lib/search/autre-langue";
import { callNumbers } from "@/lib/search/numeros";
import { nearWord } from "@/lib/search/pages";

export interface Emergency {
  title: string;
  text: string;
  source: { label: string; url: string } | null;
  /** Numéros cités par la consigne, à appeler d'un geste. */
  numbers: string[];
  /** La consigne courte dans la langue de la question (« fire in the kitchen »), au-dessus de la carte française. */
  dite?: { langue: string; texte: string };
}

const NUMEROS = {
  titre: "Besoin d'aide tout de suite",
  texte:
    "Une personne est en danger : appelez le 15 (Samu), le 18 (pompiers) ou le 112. Une agression ou un vol en cours : le 17.",
  source: {
    label: "Service-Public, les numéros d'urgence",
    url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F33954",
  },
};

/** Un mot seul, et la phrase dont il est le raccourci ; null : les numéros. */
const MOTS_SEULS: readonly [RegExp, string | null][] = [
  [/^(?:(?:au |le |il y a le )?feu|incendie)$/, "depart de feu"],
  [/^(?:reanimation|(?:un |le )?defibrillateur|dae)$/, "massage cardiaque"],
  [/^(?:evanoui\w*|inconsciente?|noyade|se noie|noyee?|perte de connaissance)$/, "une personne est inconsciente"],
  [/^(?:crise d )?(?:epilepsie|epileptique|convulsions?)$/, "une personne convulse"],
  [/^(?:ca |il |elle )?(?:saigne|saignement|sang)(?: beaucoup)?$/, "hemorragie"],
  [
    /^(?:(?:le |appeler le )?(?:samu|smur)|(?:les |appeler les )?(?:pompiers?|secours)|au secours|sos|a l aide|(?:un )?malaise|(?:une )?intoxication|ambulance|urgences?|urgence vitale|numeros? d urgence|numero (?:du |des )?(?:samu|pompiers|secours))$/,
    null,
  ],
];

/** « Étoufement », « hemoragie » : tapé vite, une lettre à côté. Mots longs seulement, qui ne ressemblent à rien d'autre. */
const A_UNE_LETTRE = [
  "etouffement",
  "hemorragie",
  "reanimation",
  "electrocution",
  "evanouissement",
  "epilepsie",
  "incendie",
  "pompiers",
  "ambulance",
  "defibrillateur",
];

export function emergencyFor(q: string): Emergency | null {
  const lue = autreLangue(q);
  if (lue?.danger && lue.fr) {
    const e = consigneFrancaise(lue.fr);
    return e && { ...e, dite: { langue: lue.langue, texte: lue.dit } };
  }
  return consigneFrancaise(q);
}

function consigneFrancaise(q: string): Emergency | null {
  const typed = normaliser(q).trim();
  if (!typed) return null;
  const text = A_UNE_LETTRE.find((w) => nearWord(typed, w)) ?? typed;
  const alone = MOTS_SEULS.find(([re]) => re.test(text));
  const found = alone ? (alone[1] ? dangerDit(alone[1]) : NUMEROS) : (dangerDit(text) ?? petitAccident(text));
  if (!found) return null;
  return {
    title: found.titre,
    text: found.texte,
    source: found.source ?? null,
    numbers: callNumbers(found.texte),
  };
}
