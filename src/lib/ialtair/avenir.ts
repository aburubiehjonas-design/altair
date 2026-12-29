import type { Bloc } from "./reponse";

/**
 * « Combien je vais faire cet été ? », « prévision pour le 14 juillet » : la question parle de ce qui vient. Une période déjà
 * finie n'y répond jamais (CA15-144).
 */
const FUTUR =
  /(?<= |^)(?:(?:vais|va|allons|vont) (?:(?:je|t on|on|nous|t il|t elle) )?(?:\w+ ){0,2}\w+(?:er|ir|re|oir)|devrai|devrons|paierai|paierons|sera|seront|aurai|aurons|(?:je|j|on|nous) (?:\w{1,3} )?(?!vrai)\w{2,}(?:rai|ra|rons)|(?!(?:camera|opera|sandra|alexandra|cassandra)(?= |$))\w{3,}(?:era|eront|dra|dront)|\w{2,}(?:rai je|ra t (?:on|il|elle)|rons nous|ront ils)|il (?:me |nous )?(?:restera|manquera|faudra)|previsions?|prevue?s?|prevoir)(?= |$)/;

/** « Je vais regarder les ventes de juillet », « j'aurai besoin du CA d'octobre » : le futur ne porte pas sur le chiffre. */
export const DEMANDE_POLIE =
  /(?<= |^)(?:(?:vais|va|allons) (?:\w+ ){0,2}(?:parler|discuter|voir|regarder|consulter|verifier|comparer|analyser|avoir besoin)|(?:voudrai|aimerai|souhaiterai|pourrai|pourra)(?= )|aurai besoin)/;

/** « Quel était mon bénéfice prévu en novembre ? » : une prévision d'alors (CA15-150). */
const AU_PASSE = /(?<= |^)(?:etait|etaient|avait|avais|avions|avaient)(?= |$)/;

/** Les prévisions d'alors ne sont pas gardées : la réponse le dit avant de donner ce qui a été fait. */
export function direAncienPrevu(question: string, blocs: Bloc[]): Bloc[] {
  const [premier, ...reste] = blocs;
  if (!premier || !AU_PASSE.test(question) || !/(?<= )(?:prevue?s?|estimee?s?)(?= |$)/.test(question)) return blocs;
  if (!["ca", "resultat", "charges", "marge", "personnel", "couverts"].includes(premier.sujet)) return blocs;
  if (premier.certitude === "absente") return blocs;
  return [
    {
      ...premier,
      texte: `Je ne garde pas les anciennes prévisions : voici ce qui a été fait. ${premier.texte}`,
      certitude: "partielle",
    },
    ...reste,
  ];
}

/** Une année écrite, « dernier » ou « passé » : la personne a dit laquelle, même au futur. */
const PERIODE_DATEE = /(?<= |^)(?:20\d\d|derniere?s?|passee?s?|il y a)(?= |$)/;

/** « Combien on a fait pour la Saint-Valentin ? » : des ventes déjà faites. */
export const DEJA_VENDU =
  /(?<= |^)(?:j ai|on a|nous avons|a t on|ai je|avons nous) (?:\w+ ){0,2}(?:fait|vendu|gagne|encaisse|realise|servi|eu|perdu|depense)(?= |$)/;

export const parleAuFutur = (texte: string) =>
  FUTUR.test(texte) &&
  !AU_PASSE.test(texte) &&
  !DEJA_VENDU.test(texte) &&
  !DEMANDE_POLIE.test(texte) &&
  !PERIODE_DATEE.test(texte);
