/**
 * « Combien je vais faire cet été ? », « prévision pour le 14 juillet » : la question parle de ce qui vient. Une période déjà
 * finie n'y répond jamais (CA15-144).
 */
const FUTUR =
  /(?<= |^)(?:(?:vais|va|allons|vont) (?:(?:je|t on|on|nous|t il|t elle) )?(?:\w+ ){0,2}\w+(?:er|ir|re|oir)|devrai|devrons|paierai|paierons|sera|seront|aurai|aurons|(?:je|j|on|nous) (?:\w{1,3} )?(?!vrai)\w{2,}(?:rai|ra|rons)|(?!(?:camera|opera|sandra|alexandra|cassandra)(?= |$))\w{3,}(?:era|eront|dra|dront)|\w{2,}(?:rai je|ra t (?:on|il|elle)|rons nous|ront ils)|il (?:me |nous )?(?:restera|manquera|faudra)|previsions?|prevue?s?|prevoir)(?= |$)/;

/** « Je vais regarder les ventes de juillet », « j'aurai besoin du CA d'octobre » : le futur ne porte pas sur le chiffre. */
export const DEMANDE_POLIE =
  /(?<= |^)(?:(?:vais|va|allons) (?:\w+ ){0,2}(?:voir|regarder|consulter|verifier|comparer|analyser|avoir besoin)|(?:voudrai|aimerai|souhaiterai|pourrai|pourra)(?= )|aurai besoin)/;

/** Une année écrite, « dernier » ou « passé » : la personne a dit laquelle, même au futur. */
const PERIODE_DATEE = /(?<= |^)(?:20\d\d|derniere?s?|passee?s?|il y a)(?= |$)/;

/** « Combien on a fait pour la Saint-Valentin ? » : des ventes déjà faites. */
export const DEJA_VENDU =
  /(?<= |^)(?:j ai|on a|nous avons|a t on|ai je|avons nous) (?:\w+ ){0,2}(?:fait|vendu|gagne|encaisse|realise|servi|eu|perdu|depense)(?= |$)/;

export const parleAuFutur = (texte: string) =>
  FUTUR.test(texte) && !DEJA_VENDU.test(texte) && !DEMANDE_POLIE.test(texte) && !PERIODE_DATEE.test(texte);
