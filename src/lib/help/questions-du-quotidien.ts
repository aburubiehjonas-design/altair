/**
 * Questions de tous les jours qui n'avaient pas de réponse, ou une réponse à côté (audit 360°, chantier 17, tour 249). À part
 * d'`index.ts` et de `questions-graves.ts` pour ne pas les alourdir. Mêmes règles que les autres réponses : `Answer`, dans `index.ts`.
 */
import type { Answer } from "./index";

/** Du côté du responsable. */
export const QUOTIDIENNES: readonly Answer[] = [
  {
    // Code de l'environnement, L541-15-10 : le client peut emporter ce qu'il n'a pas fini, boisson comprise.
    words: [],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / bouteille /.test(asked) &&
      / (?:fini\w*|entamee?|ouverte|emporter|emporte) /.test(asked),
    gerant: true,
    text: "Un client peut emporter ce qu'il n'a pas fini, même sa bouteille. Rebouchez-la, et proposez un sac. S'il conduit, conseillez-lui de la mettre dans le coffre.",
  },
  {
    // L3133-4 et L3133-6 : jour chômé, sauf activité qui ne peut pas s'interrompre ; payé double.
    words: [],
    when: (asked) =>
      / 1er mai /.test(asked) &&
      / (?:ouvrir|ouvre|ouvert|travailler|droit|obligee?|peu\w*) /.test(asked) &&
      !/ (?:paye\w*|double) /.test(asked),
    unless: ["planning", "réservation"],
    gerant: true,
    text: "Vous pouvez ouvrir seul. Faire travailler l'équipe n'est permis que si l'activité ne peut pas s'arrêter : demandez avant à l'inspection du travail, au 0 806 000 126. Ce jour travaillé est payé double.",
    guide: "indiquer-les-jours-fermes",
  },
  {
    words: [],
    when: (asked) =>
      / (?:apprenti|apprentie|alternant|alternante) /.test(asked) && / (?:ecole|cfa|cour|classe|centre) /.test(asked),
    unless: ["embaucher", "prime", "aide"],
    gerant: true,
    text: "Demandez son calendrier au centre de formation, puis notez ses jours de cours au planning. Ils comptent comme du travail et sont payés : ne lui demandez pas de venir ces jours-là en plus.",
    guide: "poser-une-absence",
  },
  {
    // entreprendre.service-public.fr : occupation du domaine public.
    words: [],
    when: (asked) =>
      / (?:table|chaise|terrasse|chevalet|ardoise|parasol)s? /.test(asked) &&
      / (?:trottoir|rue|dehor|place publique|autorisation) /.test(asked) &&
      / (?:mettre|installer|poser|sortir|ouvrir|autorisation|demander|droit) /.test(asked),
    unless: ["fumer", "voisin", "réservation"],
    gerant: true,
    text: "Il faut l'autorisation de la mairie avant d'installer quoi que ce soit sur le trottoir. Elle est payante, à votre nom, et se redemande en cas de vente. Laissez le passage libre pour un fauteuil roulant, et rangez l'autorisation dans vos papiers.",
    guide: "ranger-les-papiers-du-restaurant",
  },
];

/** Du côté du salarié. */
export const MES_QUOTIDIENNES: readonly Answer[] = [
  {
    // code.travail.gouv.fr : les restaurants donnent le repos par roulement, sans majoration prévue pour le dimanche.
    words: [],
    when: (asked) =>
      / dimanche /.test(asked) &&
      / (?:force\w*|oblige\w*|refuser|droit|paye\w*|double|majore\w*) /.test(asked) &&
      !/ (?:heure|quand|payee? pas|paie pas|pas payee?) /.test(asked),
    text: "Un restaurant a le droit d'ouvrir le dimanche : votre repos tombe alors un autre jour. La loi ne prévoit pas de paie en plus. Votre contrat promet le dimanche libre ? Montrez-le à votre responsable.",
    guide: "voir-mon-contrat",
  },
  {
    // R4228-20 : vin, bière, cidre et poiré seulement, sauf interdiction du restaurant.
    words: [],
    when: (asked) =>
      / (?:boire|bois?|boi) .*(?:verre|vin|biere|alcool|coup|apero|cocktail) /.test(asked) &&
      / (?:service|travail|pause|je|on) /.test(asked),
    unless: ["client", "clients", "eau", "trop", "problème", "arrêter de"],
    text: "Demandez d'abord : beaucoup de restaurants l'interdisent pendant le service, et les alcools forts sont interdits au travail. Couteaux, feu et route deviennent dangereux, et un accident peut vous être reproché.",
  },
  {
    // service-public.fr : préavis d'un ou deux mois, demande à la caisse environ cinq mois avant.
    words: [],
    when: (asked) => / retraite /.test(asked) && / (?:je|ma|mon|partir|prendre) /.test(asked),
    text: "Faites deux démarches. Votre retraite se demande sur info-retraite.fr, environ 5 mois avant. Et prévenez votre responsable par écrit : en général 1 mois avant, ou 2 si vous êtes là depuis 2 ans. Demandez aussi votre prime de départ.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:plu de logement|sans? logement|a la rue|sans? abri|dors? (?:dan|dehor|a la rue)|expulse\w*|plu de toit) /.test(
        asked,
      ),
    text: "Appelez le 115, gratuit jour et nuit, pour dormir à l'abri ce soir. Une assistante sociale de la mairie peut vous aider ensuite, et Action Logement aussi quand on est salarié. Votre attestation de travail se fait dans ALTAIR.",
    guide: "faire-mon-attestation-employeur",
  },
  {
    words: [],
    when: (asked) =>
      / (?:refuse\w*|veut pa|accepte pa) .*arret(?: maladie| de travail)? /.test(asked) &&
      !/ (?:accident|conge|vacance|payer|paye) /.test(asked),
    text: "Votre responsable ne peut pas refuser un arrêt signé par un médecin. Envoyez-le sous 48 heures, à lui et à la Sécurité sociale, puis restez chez vous. On insiste pour que vous veniez ? Gardez les messages.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    words: [],
    when: (asked) => / (?:nettoyer|laver|faire) .*(?:toilette|wc|sanitaire)s? /.test(asked),
    unless: ["quand", "fréquence", "noter"],
    text: "Le ménage peut faire partie de votre travail : regardez votre contrat. Demandez des gants et des produits, ils sont fournis. Lavez-vous les mains et changez de tablier avant de revenir en cuisine.",
    guide: "voir-mon-contrat",
  },
  {
    words: [],
    when: (asked) =>
      / (?:collegue|cuisinier|serveur|serveuse|plongeur|chef) (?:sent|pue) /.test(asked) ||
      / sent mauvai (?:de|sou) /.test(asked),
    unless: ["alcool", "vin", "gaz", "brûlé", "client"],
    text: "Dites-le-lui seul à seul, avec gentillesse, ou demandez à votre responsable de le faire. Pas devant l'équipe : il ne le sait peut-être pas, ou il est malade.",
  },
  {
    // L3242-1 : le salaire se paie une fois par mois.
    words: [
      "salaire est arrivé en retard",
      "salaire arrive en retard",
      "salaire en retard",
      "payé en retard",
      "paie en retard",
    ],
    text: "Le salaire se paie une fois par mois, à la même date. Demandez la date par écrit et gardez la preuve du virement. Des frais de banque à cause du retard ? Demandez leur remboursement. Cela recommence : l'inspection du travail répond gratuitement.",
  },
];
