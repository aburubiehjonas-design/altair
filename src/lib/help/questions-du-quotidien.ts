/**
 * Questions de tous les jours qui n'avaient pas de réponse, ou une réponse à côté (audit 360°, chantier 17, tour 249). À part
 * d'`index.ts` et de `questions-graves.ts` pour ne pas les alourdir. Mêmes règles que les autres réponses : `Answer`, dans `index.ts`.
 */
import type { Answer } from "./index";

const cookedYesterday = (asked: string): boolean =>
  / (?:servir|resservir|utiliser|rechauffer|manger) /.test(asked) &&
  (/ (?:cuit|cuite|cuisine|cuisinee) (?:\w+ )?(?:la veille|hier) /.test(asked) ||
    (/ (?:plat|riz|poulet|viande|poisson|sauce|soupe|pate|legume|gratin|puree|dessert|gateau|creme|repa|bouillon|quiche|tarte) /.test(
      asked,
    ) &&
      / (?:prepare|preparee|fait|faite) (?:la veille|hier) /.test(asked)));
/** Resté dehors, odeur, aspect, panne de froid, déjà servi : on ne sert pas. */
const DOUBTFUL =
  / (?:dehor|oublie\w*|laisse\w*|hor|sorti\w*|sent|sen|odeur|pue|bizarre|louche|nuit|journee|tourne\w*|moisi\w*|gonfle\w*|colle\w*|gluant\w*|visqueu|couleur|gout|acide|mousse|mouche|tombe\w*|tiede|ambiante|panne|coupure|arrete|deja servi\w*|revenu\w*|assiette|reste\w* (?:dehor|sorti\w*|sur|dan|au|a|en|toute|hor|\d+)|sur (?:le|la) (?:feu|table|plan|plaque|comptoir)) /;

/** Du côté du responsable. */
export const QUOTIDIENNES: readonly Answer[] = [
  {
    // Code de l'environnement, L541-15-10 : le client peut emporter ce qu'il n'a pas fini, boisson comprise.
    words: [],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / bouteille (?!de gaz)/.test(asked) &&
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
    unless: ["planning", "réservation", "fermer", "fermé", "ferme"],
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
    unless: ["fumer", "voisin", "réservation", "tablette", "altair", "application", "menu", "carte", "commande"],
    gerant: true,
    text: "Il faut l'autorisation de la mairie avant d'installer quoi que ce soit sur le trottoir. Elle est payante, à votre nom, et se redemande en cas de vente. Laissez le passage libre pour un fauteuil roulant, et rangez l'autorisation dans vos papiers.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    words: ["chèque vacances pour", "chèques vacances pour", "chèque vacances à", "chèques vacances à"],
    when: (asked) =>
      / (?:cheque|ancv)\w* /.test(asked) &&
      / vacance /.test(asked) &&
      / (?:donner|offrir|salarie|employe|equipe|personnel) /.test(asked),
    unless: ["client", "clients", "accepter", "encaisser", "payer avec"],
    gerant: true,
    text: "Vous pouvez en offrir à l'équipe : la commande se fait auprès de l'ANCV, pas dans ALTAIR. Demandez d'abord à votre comptable la part à payer et les règles pour être exonéré de charges.",
  },
  {
    // Un temps partiel gagne autant de jours qu'un temps plein (service-public.fr).
    words: [],
    when: (asked) =>
      / (?:temps? partiel|mi temps?) /.test(asked) &&
      / conge /.test(asked) &&
      / (?:combien|droit|calcul\w*|compte\w*|gagne\w*|acquier\w*|cumule\w*|autant|nombre) /.test(asked),
    unless: ["avenant", "maternité", "parental"],
    gerant: true,
    text: "Il gagne autant de jours qu'à temps plein : 2,5 jours par mois de travail. On compte ensuite tous les jours ouvrables à partir du premier jour où il aurait travaillé, même ceux où il ne vient pas d'habitude. ALTAIR fait le calcul.",
    guide: "voir-les-soldes-de-conges",
  },
  {
    words: ["parler au patron", "parler au responsable", "voir le patron", "parler au gérant", "parler au directeur"],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / (?:veu\w*|demande|exige) .*(?:parler|voir) .*(?:patron|gerant|directeur|responsable) /.test(asked),
    unless: ["mon patron", "salarié"],
    gerant: true,
    text: "Allez-y tout de suite, à l'écart des autres tables. Laissez-le parler sans le couper, redites son problème, puis proposez une solution simple. Notez ce qui s'est passé : un avis peut suivre.",
    guide: "repondre-a-un-avis",
  },
  {
    // Un serveur, un livreur ou un candidat absent n'a rien à voir avec une table réservée.
    words: ["réservation non venue"],
    when: (asked) =>
      (/ (?:reservation|table reservee?|client qui a reserve) .*(?:vient pas|viennent pas|pas venu\w*|jamais? venu\w*|en retard) /.test(
        asked,
      ) ||
        / (?:reservation|table|client\w*) .*(?:est|sont) (?:pas|jamais?) presente\w* /.test(asked)) &&
      !/ (?:serveu\w*|cuisinier\w*|plongeu\w*|extra|equipe|livreu\w*|fournisseu\w*|candidat\w*|salarie\w*|employe\w*) /.test(
        asked,
      ),
    unless: ["google", "alerte"],
    gerant: true,
    text: "Appelez le client, attendez un quart d'heure, puis redonnez la table. Dans Réservations, touchez « Non venue » : vous le verrez la prochaine fois. ALTAIR ne prend ni acompte ni carte bancaire à la réservation.",
    guide: "changer-ou-annuler-une-reservation",
  },
  {
    // service-public.fr F31707 : un mois après l'ordre de payer d'un commissaire de justice ; le juge peut accorder des délais.
    words: ["loyer impayé", "loyers impayés", "retard de loyer"],
    when: (asked) => / loyer\w* /.test(asked) && / (?:peux?|peut|pouvon\w*|arrive) (?:pas|plu) /.test(asked),
    unless: ["client", "salarié", "note", "noter", "saisir"],
    gerant: true,
    text: "Écrivez au propriétaire avant la date et proposez un paiement en plusieurs fois. Un ordre de payer apporté par un commissaire de justice laisse un mois : passé ce délai, vous pouvez perdre le bail. Demandez vite des délais au juge, avec votre comptable.",
    guide: "suivre-la-tresorerie",
  },
  {
    words: [
      "refuser une augmentation",
      "demande une augmentation",
      "veut une augmentation",
      "augmentation à un salarié",
    ],
    unless: ["smic", "prix", "fournisseur", "loyer"],
    gerant: true,
    text: "Rien ne vous oblige, tant qu'il gagne au moins le minimum de sa catégorie. Recevez-le, dites votre raison et une date pour en reparler. Vous dites oui ? Écrivez-le dans un avenant et prévenez votre comptable.",
    guide: "faire-un-avenant",
  },
  {
    words: [],
    when: (asked) =>
      / (?:inspecteur|inspectrice|inspection|controleur) du travail /.test(asked) &&
      / (?:est la|arrive\w*|vient|passe|debarque\w*|demande|devant|controle) /.test(asked),
    unless: ["numéro", "affichage", "appeler"],
    gerant: true,
    text: "Laissez-le entrer : il peut venir sans prévenir, et lui faire barrage est puni. Demandez à voir sa carte. Montrez le registre du personnel, les horaires de l'équipe et les contrats. Il manque un papier ? Dites-le, et notez la date à laquelle vous l'enverrez.",
    guide: "preparer-un-controle-urssaf",
  },
  {
    // Circulaire du 14/04/2026 (peps.sante.gouv.fr) : fermeture jusqu'à six mois, même sans complicité.
    words: ["dealer", "dealers"],
    when: (asked) =>
      / (?:drogue|cocaine|coke|cannabi|shit|beuh|heroine|poudre blanche|sachet de poudre|fume\w* (?:un|des) joint) /.test(
        asked,
      ) &&
      / (?:vend\w*|deal\w*|trafic|trouve\w*|laisse\w*|oublie\w*|cache\w*|client\w*|toilette|terrasse|table|devant) /.test(
        asked,
      ),
    unless: ["frigo", "café", "lait", "sucre", "salarié"],
    gerant: true,
    text: "Appelez le 17, sans vous mettre en danger ni retenir personne. Un produit trouvé : n'y touchez pas, éloignez les gens et attendez la police. Notez l'heure et les faits, gardez les images : le préfet peut fermer jusqu'à 6 mois un lieu où la drogue se vend.",
  },
  {
    // L'ivresse sans autre signe : la loi interdit de resservir.
    words: [],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / (?:trop bu|boi\w* trop|ivre|bourree?|saoule?|soule?) /.test(asked) &&
      !/ (?:cafe|bourree? de) /.test(asked),
    unless: ["avis", "combien", "salarié", "serveur", "frapper", "frappe"],
    gerant: true,
    text: "Ne lui servez plus d'alcool : la loi l'interdit. Proposez de l'eau, à manger et un taxi, et ne le laissez pas conduire. Il s'endort, vomit ou répond mal : ne le laissez pas seul, et appelez le 15 au moindre doute. Il menace : le 17.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:sdf|sans? abri|clochard|a la rue) /.test(asked) &&
      / (?:dort|dormir|couche\w*|devant|porte|froid) /.test(asked),
    unless: ["salarié"],
    text: "Parlez-lui doucement. Il ne répond pas, tremble ou respire mal : appelez le 15. Sinon, appelez le 115 avec son accord : c'est gratuit, jour et nuit, et une équipe peut venir. Une boisson chaude aide aussi. Ne jetez pas ses affaires.",
  },
  {
    // service-public.fr A15510.
    words: ["service compris", "carafe d'eau", "faire payer l'eau", "eau gratuite", "eau du robinet"],
    unless: ["marron", "trouble", "couleur", "goût", "coupée", "facture", "fuite", "coupée", "coupure", "machine"],
    gerant: true,
    text: "Le service est compris dans les prix, et la carte doit l'écrire : « prix service compris ». L'eau du robinet est gratuite pour un client qui la demande, et vous devez l'afficher. L'eau en bouteille se paie au prix de la carte.",
  },
  {
    words: ["sali sa veste", "taché sa veste", "sali ses vêtements", "taché ses vêtements", "sali son manteau"],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / (?:sali\w*|tache\w*|renverse\w*) /.test(asked) &&
      / (?:veste|vetement|manteau|chemise|robe|pantalon|pull|sac|costume) /.test(asked),
    unless: ["brûlé", "brûlée", "bouillant"],
    gerant: true,
    text: "Excusez-vous tout de suite et aidez à nettoyer. Proposez de payer le pressing, sur facture. Prenez le nom, le numéro et une photo de la tache. Vêtement perdu ou cher ? Votre assurance professionnelle peut payer : appelez-la vite.",
  },
  {
    words: ["bébé pleure", "enfant pleure", "enfants courent", "enfant court", "enfants font du bruit"],
    gerant: true,
    text: "Proposez de l'aide aux parents, sans reproche : un coin calme, une petite assiette servie vite, de quoi dessiner. Proposez une autre table aux voisins gênés. Des enfants courent ? Dites aux parents que les plats chauds sont un danger.",
  },
  {
    words: ["apporter son gâteau", "apporter un gâteau", "apporte son gâteau", "apporter leur gâteau"],
    gerant: true,
    text: "C'est vous qui décidez. Si vous acceptez, préférez un gâteau de pâtissier avec son étiquette, gardez-le au froid et servez-le à part. Demandez s'il y a des allergies. Un prix pour le service ? Dites-le avant et écrivez-le sur la carte.",
  },
  {
    // justice.fr : le maire peut obliger les riverains.
    words: ["déneiger", "saler le trottoir", "verglas"],
    when: (asked) => / (?:gele|gel|neige|glace) /.test(asked) && / (?:porte|trottoir|entree) /.test(asked),
    unless: ["frigo", "congélateur", "vitrine", "dessert", "poisson", "goûter"],
    gerant: true,
    text: "Le maire peut demander à chacun de dégager le trottoir devant chez soi : regardez sur le site de la mairie. Dans tous les cas, salez l'entrée et mettez un tapis et un panneau, pour l'équipe et les clients. N'arrosez jamais une plaque de glace.",
  },
  {
    // Tour 256. Une fiche technique appartient à la société, pas à un restaurant : il n'y a rien à recopier.
    words: [],
    when: (asked) =>
      / (?:recette|fiche technique|plat|carte|menu)s? /.test(asked) &&
      / (?:(?:autre|deuxieme|second|nouveau|2e|2eme|deux?|2|tous? me|chaque) (?:resto|restaurant|etablissement|adresse)s?) /.test(
        asked,
      ) &&
      / (?:copie\w*|recopie\w*|meme|commun\w*|partage\w*|recette|fiche|mettre|retrouver) /.test(asked),
    unless: ["publication", "publier", "post", "photo", "facebook", "instagram", "bancaire", "cadeau", "prix", "vend"],
    gerant: true,
    text: "Rien à recopier : vos fiches techniques servent à tous les restaurants de votre compte. Créez le plat une seule fois, il est là partout.",
    guide: "creer-une-fiche-technique",
  },
  {
    // Le champ « Chercher un salarié » : au-dessus de la grille, et au téléphone dans la vue du jour d'une grande équipe.
    words: [],
    when: (asked) =>
      / planning /.test(asked) &&
      / (?:trouver|retrouver|chercher|cherche|voir) (?:un |une |le |la |mon |ma |que |seulement |juste )*(?:quelqu un|salarie|serveu\w*|cuisinier|nom|employe|personne)s? /.test(
        asked,
      ),
    unless: ["remplaçant", "remplacer", "extra", "embaucher"],
    gerant: true,
    text: "Sur le planning, écrivez son nom dans « Chercher un salarié » : seule sa ligne reste. Au téléphone, ce champ est là quand l'équipe du jour est grande. Effacez le nom pour revoir tout le monde.",
    guide: "faire-le-planning",
  },
  {
    // Code du travail, L1121-1 et L1132-1. Tour 257.
    words: [],
    when: (asked) =>
      / (?:amoureu\w*|en couple|sorten?t? ensemble|relation amoureuse) /.test(asked) &&
      / (?:salarie|serveu\w*|chef|cheffe|cuisini\w*|equipe|employe|collegue|commi|barman|manager)s? /.test(asked),
    gerant: true,
    text: "C'est leur vie privée : vous ne pouvez ni l'interdire ni les sanctionner pour cela. Vous pouvez agir seulement si le travail en souffre : dispute en service, passe-droit, retard. Parlez alors des faits, avec chacun, au calme.",
  },
  {
    // Le mot de passe d'une personne n'ouvre pas la tablette : elle se relie par un code (guide `relier-une-tablette`).
    words: ["mot de passe de la tablette", "mot de passe tablette", "code de la tablette", "code tablette"],
    unless: ["oublié mon", "wifi", "déverrouiller", "écran", "commande"],
    gerant: true,
    text: "La tablette de cuisine n'a pas de mot de passe ALTAIR. Elle se relie une seule fois, avec un code que vous créez dans ALTAIR. Elle demande un code à l'allumage ? C'est celui de l'appareil lui-même.",
    guide: "relier-une-tablette",
  },
  {
    words: ["à partir de combien je gagne"],
    // « Seuil de rentabilité » tout court reste la définition du lexique.
    when: (asked) =>
      / (?:seuil de rentabilite|point mort) /.test(asked) &&
      / (?:calcul\w*|combien|quand|atteint|atteindre|voir|trouver|connaitre|ou est) /.test(asked),
    gerant: true,
    text: "ALTAIR le calcule : ouvrez « Prévisions », dans Finance. « Seuil de rentabilité » montre les ventes à atteindre ce mois-ci pour couvrir vos charges, et le jour où vous y arrivez.",
    guide: "simuler-un-changement-de-prix",
  },
  {
    words: ["facture en plusieurs fois", "payer en plusieurs fois", "étaler une facture", "échéancier fournisseur"],
    when: (asked) =>
      / (?:payer|regler|etaler) /.test(asked) &&
      / (?:facture|fournisseur|loyer)s? /.test(asked) &&
      / en (?:\d|deux?|trois?|quatre|cinq|six|dix|plusieurs?) foi?s? /.test(asked),
    unless: ["client", "réservation"],
    gerant: true,
    text: "Appelez le fournisseur avant la date, proposez des dates et des montants précis, puis demandez son accord par écrit. Sans accord, il peut compter des pénalités de retard. Dans ALTAIR, la facture reste à payer jusqu'au dernier versement.",
    guide: "voir-les-factures-a-payer",
  },
  {
    // service-public F10999, relu le 30/12/2026. Tour 258.
    words: [],
    when: (asked) =>
      / (?:livreu\w*|fournisseu\w*) /.test(asked) &&
      / (?:en|du|veut du|demande du) (?:liquide|espece|cash)s? /.test(asked) &&
      / (?:payer|paie|paye|payee?|regler|regle|reglement|paiement|veut du|demande du|veut etre) /.test(asked) &&
      !/ (?:vaisselle|creme|azote|produit|savon) /.test(asked),
    gerant: true,
    text: "Entre professionnels, on peut payer en liquide jusqu'à 1 000 € par facture. Demandez toujours la facture marquée « payée », avec la date et une signature. Sans facture, ne payez pas : ce serait un achat non déclaré.",
    guide: "saisir-une-facture-a-la-main",
  },
  {
    // code.travail.gouv.fr, salarié en prison : absence à signaler, motif selon les faits.
    words: ["en prison", "incarcéré", "incarcérée", "garde à vue", "en détention"],
    unless: ["client", "cliente", "clients", "fournisseur"],
    gerant: true,
    text: "La prison seule ne permet pas de le renvoyer. Son contrat est en pause et il n'est pas payé tant qu'il ne travaille pas. Il doit vous dire qu'il est absent. Avant toute lettre, demandez conseil à un avocat ou à votre cabinet de paie.",
    guide: "poser-une-absence",
  },
  {
    // Une personne de l'équipe doit être le sujet : « la sauce sent mauvais » parle d'un produit (contre-audit de la 3093).
    words: ["odeur corporelle", "sent la transpiration", "problème d'hygiène corporelle"],
    when: (asked) =>
      / (?:salariee?|employee?|collegue|commi|serveu\w*|cuisini\w*|chef|cheffe|second|plongeu\w*|barman|barmaid|apprentie?|stagiaire|extra|equipier|equipiere|manager)s? (?:\w+ ){0,3}(?:(?:sent|sentent|sentir) (?:(?:tre|vraiment|toujour) )?(?:mauvai|fort|la sueur)|pue|se lave pas)s? /.test(
        asked,
      ),
    unless: ["client", "cliente", "clients", "dit que", "dit", "main", "mains"],
    gerant: true,
    text: "Parlez-lui seul à seul, avec douceur, en fin de service : ce peut être un souci de santé ou de logement. Parlez du travail, jamais de la personne. Une tenue propre de rechange et une douche aident. Cela dure ? La médecine du travail peut le recevoir.",
  },
  {
    // Urssaf : la cotisation part avec la déclaration de paie (DSN), le 5 ou le 15 du mois.
    words: ["payer l'urssaf", "payer urssaf", "cotisations urssaf", "régler l'urssaf"],
    unless: ["contrôle", "retard", "délai", "ne peux pas", "peux pas", "pas de quoi"],
    gerant: true,
    text: "ALTAIR ne paie pas l'Urssaf. Les cotisations partent avec la déclaration de paie que fait votre cabinet, le 5 ou le 15 du mois. Notez ici le montant prévu : il sera compté dans votre trésorerie.",
    guide: "noter-une-depense-a-venir",
  },
  {
    words: ["déclarer la tva", "déclaration de tva", "payer la tva", "faire ma tva"],
    unless: ["quand", "combien", "taux", "retard"],
    gerant: true,
    text: "ALTAIR estime la TVA à payer et la date, mais ne la déclare pas. La déclaration se fait sur impots.gouv.fr, le plus souvent par votre comptable, avec ses propres chiffres.",
    guide: "prevoir-la-tva",
  },
  {
    when: (asked) =>
      / (?:e mail|mail|email|sm|message|appel|telephone|whatsapp) /.test(asked) &&
      / (?:demande|donner|envoyer) (?:\w+ ){0,4}?mot de passe /.test(asked),
    words: [],
    unless: ["oublié", "changer", "wifi", "nouveau"],
    text: "C'est sûrement une arnaque : ALTAIR ne demande jamais votre mot de passe par e-mail, message ou téléphone. Ne répondez pas et ne touchez aucun lien. Déjà donné ? Changez-le tout de suite et prévenez votre responsable.",
    guide: "changer-mon-mot-de-passe",
  },
  {
    when: (asked) => / tablette (?:\w+ ){0,3}?demande (?:\w+ ){0,3}?(?:mot de passe|code) /.test(asked),
    words: [],
    text: "La tablette de cuisine ne demande jamais votre mot de passe à vous. Elle se relie avec un code créé dans ALTAIR par un responsable. Un code à l'allumage ? C'est celui de l'appareil lui-même.",
    guide: "relier-une-tablette",
  },
  {
    // « Le wifi demande… » a sa réponse ; ici, c'est ALTAIR qui le demande, ou quelqu'un qui se fait passer pour lui (tour 260).
    when: (asked) =>
      / (?:altair|appli|application|site) (?:\w+ ){0,3}?(?:re)?demande (?:\w+ ){0,3}?mot de passe /.test(asked),
    words: [],
    text: "Sur la page de connexion d'ALTAIR, c'est normal : tapez-le là, et nulle part ailleurs. Oublié ? Touchez « Mot de passe oublié ». Par e-mail, message ou téléphone, ALTAIR ne le demande jamais : ce serait une arnaque.",
    guide: "changer-mon-mot-de-passe",
  },
  {
    words: [
      "enfermé dans le restaurant",
      "enfermé dans le resto",
      "enfermée dans le restaurant",
      "enfermée dans le resto",
      "enfermé au restaurant",
      "enfermé au resto",
      "enfermée au restaurant",
      "enfermée au resto",
    ],
    text: "Allez à l'issue de secours : elle doit s'ouvrir de l'intérieur, sans clé. Elle résiste ? Appelez votre responsable, puis un collègue qui a les clés. De la fumée, un malaise, personne ne répond : appelez le 18 ou le 112.",
  },
  {
    // Arrêté du 28/12/2025 (aida.ineris.fr, Localtis) : l'échéance de 2026 passe à 2030, 8 % au plus depuis 2024. Relu le 30/12/2026.
    when: (asked) =>
      / gobelet /.test(asked) &&
      / (?:plastique|interdit|interdite|autorise|autorisee|droit|legal|loi|permi|encore|jetable) /.test(asked),
    words: [],
    unless: ["commander", "stock", "commande", "fournisseur", "prix"],
    gerant: true,
    text: "Un gobelet jetable tout en plastique est interdit. En carton avec un peu de plastique, 8 % au plus, il reste permis jusqu'au 1er janvier 2030. Demandez à votre fournisseur ce pourcentage par écrit, ou prenez du réutilisable.",
  },
  {
    // economie.gouv.fr, plastique à usage unique, relu le 30/12/2026.
    words: ["paille", "pailles", "couverts en plastique", "touillette", "touillettes"],
    unless: ["avalé", "avalée", "avaler", "étouffe", "commander", "stock", "allergène", "commande"],
    gerant: true,
    text: "Pailles, couverts, touillettes et boîtes en mousse de plastique jetables sont interdits depuis 2021. Prenez du papier, du bois ou du réutilisable. Un client qui a besoin d'une paille pour sa santé peut en avoir une.",
  },
  {
    words: ["dératisation combien", "dératiser combien de fois", "passage du dératiseur"],
    when: (asked) =>
      / (?:deratis\w*|nuisible|desinsectis\w*)s? /.test(asked) &&
      / (?:combien de foi|frequence|tou les combien)s? /.test(asked),
    gerant: true,
    text: "Aucun texte ne fixe un nombre de passages : c'est à vous de montrer que vous surveillez. Un contrat prévoit en général plusieurs visites par an. Gardez chaque bon de passage, et rappelez l'entreprise dès une trace.",
    guide: "suivre-les-nuisibles",
  },
  {
    words: ["menu enfant obligatoire", "plat végétarien obligatoire", "bio obligatoire", "manger bio obligatoire"],
    gerant: true,
    text: "Non : dans un restaurant privé, c'est votre choix. Mais ce qui est écrit sur la carte doit être vrai : « bio », « maison » ou « frais » se prouvent avec vos factures et vos étiquettes.",
  },
  {
    words: ["arrêter mon activité", "cesser mon activité", "mettre la clé sous la porte"],
    when: (asked) =>
      / fermer (?:\w+ ){0,3}definitivement | fermer definitivement /.test(asked) &&
      / (?:restaurant|resto|etablissement|brasserie|bistrot|bar|cafe|societe|entreprise|affaire|commerce) /.test(asked),
    unless: ["compte", "altair", "terrasse", "salle", "cuisine", "commande", "réservations"],
    gerant: true,
    text: "Parlez-en d'abord à votre comptable et à un avocat : salariés, bail, dettes et impôts ont chacun leurs délais. La fermeture se déclare ensuite sur le guichet unique des entreprises. Dans ALTAIR, ne supprimez rien avant d'avoir gardé vos papiers.",
    guide: "telecharger-ses-donnees",
  },
  {
    words: [
      "combien de jours de vacances pour",
      "combien de congés pour un salarié",
      "combien de congés pour mes salariés",
    ],
    unless: ["noël", "août", "été", "pâques"],
    gerant: true,
    text: "Chacun gagne 2,5 jours par mois de travail, soit 30 jours pour une année complète : cinq semaines, samedis compris. À temps partiel aussi. ALTAIR tient le compte de chaque salarié.",
    guide: "voir-les-soldes-de-conges",
  },
  {
    words: [],
    when: (asked) =>
      / (?:veux? plu|arrete\w*|arreter) (?:de |d )?(?:commander|travailler|acheter) (?:avec|chez|a|au) (?:\w+ ){0,2}fournisseurs? /.test(
        asked,
      ),
    gerant: true,
    text: "Archivez-le : il quitte vos listes de commande, et ses factures et ses prix restent gardés. Regardez d'abord si un contrat ou une commande en cours vous engage encore, et réglez ce qui reste dû.",
    guide: "archiver-un-fournisseur",
  },
  // Tour 263 : nouveautés 0.3528 à 0.3538.
  {
    when: (asked) =>
      / pret(?:e|ee)? /.test(asked) &&
      / (?:planning|tableau du moi|case|feuille du moi) /.test(asked) &&
      / (?:c est quoi|veut dire|signifie|(?:ecrit|marque|affiche) pret) /.test(asked),
    words: [],
    gerant: true,
    text: "« Prêt » veut dire que la personne travaille ce jour-là dans un autre de vos restaurants. Ce n'est ni un repos ni une absence. La case du planning dit lequel, et à quelles heures.",
    guide: "preter-un-salarie",
  },
  {
    // Une photo à publier, jamais celle d'un papier, d'un relevé ou d'une personne (contre-audit de la 3108).
    when: (asked) =>
      / photo (?:\w+ ){0,3}?(?:incomplete|coupee|illisible|abimee|moitie grise) /.test(asked) &&
      !/ photo (?:de|du|d|des) /.test(asked) &&
      (/^ (?:pourquoi )?(?:ma |me |mes |la |une |cette )?photo (?:est |sont )?(?:incomplete|coupee|illisible|abimee|a moitie grise) (?:pendant l envoi )?$/.test(
        asked,
      ) ||
        / (?:instagram|facebook|google|publier|publication|reseau|marketing) /.test(asked)),
    words: [],
    unless: ["fiche", "plat", "étiquette", "facture"],
    gerant: true,
    text: "La photo n'est pas arrivée en entier, souvent à cause du réseau. ALTAIR ne la publie jamais. Ajoutez-la de nouveau avec une bonne connexion, puis supprimez l'ancienne.",
    guide: "publier-une-photo-deja-la",
  },
  {
    when: (asked) =>
      / (?:c est quoi|veut dire|signifie|(?:ecrit|marque|affiche)) (?:\w+ ){0,2}?(?:prevue|publiee) le /.test(asked) &&
      / photo /.test(asked),
    words: [],
    gerant: true,
    text: "« Prévue le » : la photo attend dans une publication programmée. « Publiée le » : elle a vraiment paru. Si l'envoi a échoué, elle redevient « jamais publiée ».",
  },
  {
    when: (asked) =>
      / (?:que|seulement|limite a) 50 (?:nettoyage|releve|refroidissement|temperature|huile|controle) /.test(asked) ||
      (/ (?:que|seulement|limite a) 50 ligne /.test(asked) &&
        / (?:registre|haccp|nettoyage|releve|temperature) /.test(asked)),
    words: [],
    gerant: true,
    text: "Rien n'est perdu : les registres s'affichent par pages de 50 lignes. Touchez « Suivant » en bas de la liste pour lire les plus anciennes.",
    guide: "retrouver-danciens-releves",
  },
  {
    words: ["part mutuelle", "part de la mutuelle", "part employeur sous la moitié", "payer de mutuelle"],
    gerant: true,
    text: "Le restaurant paie au moins la moitié de la cotisation. Si la part notée est plus basse, une alerte s'affiche dans la fiche du salarié : vérifiez le montant avec votre comptable.",
    guide: "ajouter-une-mutuelle",
  },
  {
    when: (asked) =>
      / (?:deja prevu|travaille deja|deu restaurant en meme temp|chevauche)\w* /.test(asked) &&
      / (?:autre|deu) (?:restaurant|resto|etablissement) /.test(asked),
    words: [],
    unless: ["légal", "droit", "autorisé", "interdit"],
    gerant: true,
    text: "Le planning vous le dit : la case du jour nomme l'autre restaurant et ses heures. Un chevauchement, moins de 11 h de repos ou un trajet trop court s'affichent avant d'enregistrer.",
    guide: "preter-un-salarie",
  },
  // Tour 264 : questions qui recevaient une réponse voisine. Chiffres relus le 30/12/2026 sur justice.fr et code.travail.gouv.fr.
  {
    when: (asked) => / garder (?:\w+ ){0,2}?pourboire /.test(asked),
    words: [],
    unless: ["caisse", "ses pourboires", "mes pourboires", "jusqu'à"],
    gerant: true,
    text: "Non : les pourboires laissés pour le service vont en entier à l'équipe en contact avec les clients, ceux payés par carte aussi. L'employeur n'en garde rien. Écrivez avec l'équipe comment ils se partagent.",
  },
  {
    when: (asked) =>
      / (?:licencier|virer|renvoyer) /.test(asked) && / (?:periode d essai|pendant l essai|a l essai) /.test(asked),
    words: [],
    unless: ["me virer", "me licencier", "me renvoyer", "apprenti", "apprentie", "apprentissage"],
    gerant: true,
    text: "Pendant l'essai, on met fin à l'essai : ce n'est pas un licenciement. La raison doit tenir au travail, jamais à la santé ou à une grossesse. Prévenez par écrit : 24 h avant, 48 h après 8 jours, 2 semaines après 1 mois, 1 mois après 3 mois.",
    guide: "enregistrer-un-depart",
  },
  {
    when: (asked) =>
      / (?:payer|paie|verser) (?:\w+ ){0,2}?salaire /.test(asked) && / (?:en retard|plu tard) /.test(asked),
    words: [],
    gerant: true,
    text: "Le salaire se verse une fois par mois, à date fixe : un retard peut coûter une amende et des dommages au salarié. Trésorerie trop juste ? Prévenez l'équipe, versez un acompte et appelez vite votre comptable.",
    guide: "suivre-la-tresorerie",
  },
  {
    // Code du travail, articles D3141-1 et D3141-2.
    when: (asked) =>
      / (?:travaille|travailler|bosse|bosser|job|boulot|extra) /.test(asked) &&
      / (?:autre|ailleur|deuxieme|second|extra) /.test(asked) &&
      / (?:pendant|durant) (?:\w+ ){0,2}?(?:conge|vacance) /.test(asked),
    words: [],
    text: "Non : pendant les congés payés, on ne travaille pas pour un autre employeur, même quelques heures. Le salarié et celui qui l'embauche risquent des dommages et intérêts. Un congé sans solde suit d'autres règles : demandez avant.",
  },
  {
    // Code du travail, article L6222-18.
    when: (asked) =>
      / (?:apprenti|apprentie|apprentissage) /.test(asked) &&
      (/ (?:licencier|virer|renvoyer|rompre|arreter|rupture) /.test(asked) ||
        / (?:periode d essai|45 jour) /.test(asked)),
    words: [],
    unless: ["me virer", "arrêt maladie", "machine"],
    gerant: true,
    text: "Pendant ses 45 premiers jours de travail au restaurant, hors école, vous pouvez arrêter le contrat par écrit, sans donner de raison. Après, il faut son accord ou un cas prévu par la loi. Prévenez aussi l'école et l'organisme qui finance.",
  },
  {
    // code.travail.gouv.fr, cumul d'emplois.
    when: (asked) =>
      / (?:travaille|travailler|bosse|job|boulot|emploi) /.test(asked) &&
      / (?:autre|deu|deuxieme|second) (?:restaurant|resto|job|boulot|emploi|patron) /.test(asked) &&
      / (?:legal|droit|autorise|interdit|permi) /.test(asked),
    words: [],
    unless: ["congé", "congés", "vacances"],
    gerant: true,
    text: "Oui, il en a le droit, sauf clause d'exclusivité valable ou travail chez un concurrent. Au total, pas plus de 10 heures par jour et 48 heures par semaine en général. Demandez-lui une attestation écrite.",
  },
  {
    when: (asked) =>
      / (?:combien|quel chiffre) /.test(asked) &&
      / vendre /.test(asked) &&
      / (?:payer|couvrir|rembourser) /.test(asked) &&
      / (?:loyer|charge|salaire|credit) /.test(asked),
    words: [],
    unless: ["moins de", "le menu", "le plat"],
    gerant: true,
    text: "Divisez le montant à payer par la part qui vous reste après les marchandises. Exemple : 3 000 € de loyer, 70 € gardés sur 100 € vendus, soit environ 4 300 € de ventes hors taxes. Ajoutez vos autres charges au calcul.",
  },
];

/**
 * « J'ai fait 13 heures » est une durée ; « de 10h à 14h », « à 14h » sont des heures d'horloge (contre-audit de la 3078).
 * Deux heures dites sans « au lieu de » : des horaires, pas une durée.
 */
function longueJournee(asked: string): boolean {
  const durees = asked.replace(
    / (plus? |journee |service )?(?:a|de|entre|et|vers?|avant|apres?|depuis?|jusqu a|puis?) (?=\d{1,2} ?h)/g,
    (tout, avant) => (avant ? tout : " horloge"),
  );
  return (
    / (?:12|13|14|15|16|douze|treize|quatorze|quinze|seize) ?h(?:eure)?s? /.test(durees) &&
    ((durees.match(/\d{1,2} ?h/g) ?? []).length < 2 || / au lieu /.test(asked))
  );
}

/** Du côté du salarié. */
export const MES_QUOTIDIENNES: readonly Answer[] = [
  // Tour 264 : questions qui recevaient une réponse voisine. Chiffres relus le 30/12/2026 sur justice.fr et code.travail.gouv.fr.
  {
    when: (asked) => / enceinte /.test(asked) && / (?:ai|a) (?:\w+ ){0,1}?(?:mange|bu|goute|avale) /.test(asked),
    words: [],
    text: "Pas de fièvre et tout va bien ? Parlez-en quand même à votre médecin ou à votre sage-femme, en disant quoi et quand. De la fièvre, des frissons ou mal au ventre ? Appelez un médecin aujourd'hui, ou le 15.",
  },
  {
    when: (asked) =>
      / enceinte /.test(asked) &&
      / (?:manger|mange|boire|tartare|fromage|saumon|lait cru|cru|crue|sushi|charcuterie) /.test(asked),
    words: [],
    unless: ["café", "où", "pause"],
    text: "Enceinte, on évite l'alcool, la viande et le poisson crus ou fumés, la charcuterie, les œufs crus et le fromage au lait cru. Une cliente le demande ? Proposez un plat bien cuit et vérifiez en cuisine.",
  },
  {
    when: (asked) =>
      / (?:client|cliente|parent|famille|couple|quelqu un|gen|il|elle) (?:a|ont) oublie (?:un|une|son|sa|leur) (?:petit |petite )?(?:enfant|bebe|fille|gamin|fil(?! (?:de|du|d|electrique|chargeur|telephone|usb))) /.test(
        asked,
      ),
    words: [],
    unless: ["voiture"],
    text: "Gardez l'enfant à l'intérieur, au calme, avec deux adultes de l'équipe, et prévenez votre responsable. Appelez les parents si vous avez leur numéro. Personne ne revient vite ? Appelez le 17.",
  },
  {
    when: (asked) =>
      / temperature /.test(asked) &&
      / (?:garder|garde|tenir|maintenir) (?:\w+ ){0,2}?(?:plat|sauce|soupe|repa) (?:au )?chaud /.test(asked),
    words: [],
    text: "63 °C au moins, jusqu'au service. Mesurez au cœur du plat, pas l'air du bain-marie. En dessous ? Réchauffez vite et prévenez votre responsable.",
  },
  {
    when: (asked) =>
      / plat temoin /.test(asked) && / (?:combien de (?:temp|jour)|jeter|jusqu a quand|conserver) /.test(asked),
    words: [],
    text: "Au moins 5 jours après le dernier service, au froid entre 0 et 3 °C, avec le nom du plat et la date. C'est obligatoire en restauration collective : cantine, crèche, hôpital. Demandez la règle de la maison.",
  },
  {
    when: (asked) =>
      / (?:viande hachee|steak hache) /.test(asked) &&
      / (?:garder|garde|conserver|stocker|ranger) /.test(asked) &&
      / (?:temperature|combien de (?:temp|jour)|ou|comment) /.test(asked),
    words: [],
    text: "Au plus froid du frigo : entre 0 et 2 °C. Hachée sur place, elle se cuit ou se sert le jour même. En barquette, regardez la date limite. Jamais laissée sur le plan de travail.",
  },
  {
    when: (asked) =>
      / (?:trancheuse|trancheur|hachoir) /.test(asked) &&
      / (?:utiliser|utilise|se servir|sert|droit|couper|toucher|peut|peu) /.test(asked) &&
      (/ (?:stagiaire|apprenti|apprentie|mineur) /.test(asked) ||
        / (?:j ai|(?:il|elle|serveur|serveuse|commi|apprenti|apprentie|stagiaire|collegue|salarie|salariee|jeune) (?:a|de)) 1[4567] ans? /.test(
          asked,
        )),
    words: [],
    text: "Avant 18 ans, la trancheuse et le hachoir sont interdits, sauf en formation, avec une autorisation déclarée et un adulte à côté. Pas sûr ? Ne touchez pas la machine et demandez à votre responsable.",
  },
  {
    when: (asked) =>
      / (?:j ai|(?:il|elle|serveur|serveuse|commi|apprenti|apprentie|stagiaire|collegue|salarie|salariee|jeune) (?:a|de)) 1[45] ans? /.test(
        asked,
      ) &&
      / (?:finir|fini|travailler|travaille|rester|service|fermeture) /.test(asked) &&
      / (?:soir|nuit|\d+ ?h|heure|minuit|tard|fermeture) /.test(asked),
    unless: ["par semaine", "par jour"],
    words: [],
    text: "Avant 16 ans, pas de travail entre 20 h et 6 h, et 14 heures de repos entre deux journées. On vous demande de rester plus tard ? Dites-le à votre responsable ou à vos parents.",
  },
  {
    when: (asked) =>
      / (?:j ai|(?:il|elle|serveur|serveuse|commi|apprenti|apprentie|stagiaire|collegue|salarie|salariee|jeune) (?:a|de)) 1[4567] ans? /.test(
        asked,
      ) && / (?:porter|soulever) /.test(asked),
    words: [],
    text: "Avant 18 ans, pas plus de 20 % de votre poids sans l'avis du médecin du travail : 12 kg si vous pesez 60 kg. Prenez un chariot ou demandez à un collègue.",
  },
  {
    // service-public.fr F20740.
    words: [],
    when: (asked) =>
      / mutuelle /.test(asked) && / (?:refuser|refuse|oblige\w*|obligatoire|garder|dispense|deja) /.test(asked),
    text: "En général, elle est obligatoire. Vous pouvez la refuser par écrit, dès l'embauche, si vous êtes déjà couvert, par exemple par celle de votre conjoint, si vous avez l'aide de la Sécurité sociale, ou pour certains contrats courts. Joignez la preuve.",
    guide: "envoyer-un-papier-a-mon-responsable",
  },
  {
    words: [],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / (?:mon numero|mon telephone|mon instagram|mon insta|mon snap|mon adresse|mon prenom) /.test(asked) &&
      / (?:demande|veut|veu|insiste) /.test(asked),
    text: "Vous pouvez dire non : « Je suis au travail, désolé. » Ne donnez ni votre numéro ni celui d'un collègue. La personne insiste ou vous attend dehors ? Dites-le tout de suite à votre responsable et ne partez pas seul. En danger, appelez le 17.",
  },
  {
    words: [
      "client m'a insulté",
      "client m'a insultée",
      "client m'insulte",
      "cliente m'insulte",
      "cliente m'a insulté",
      "cliente m'a insultée",
    ],
    text: "Ne répondez pas sur le même ton : éloignez-vous et appelez votre responsable, c'est à lui de prendre la suite. Notez l'heure, la table et les mots. Menaces, insultes racistes ou sexistes : vous pouvez porter plainte. En danger, appelez le 17.",
  },
  {
    // Code du travail, L3244-1 : les pourboires vont à ceux qui servent les clients.
    words: [],
    when: (asked) =>
      / pourboire /.test(asked) && / (?:vole\w*|garde\w*|prend\w*|pri|donne pas|rend pas|confisque\w*) /.test(asked),
    text: "Les pourboires vont à ceux qui servent les clients : ni un collègue ni le patron ne peut les garder pour lui. Notez les dates et les montants, puis parlez-en à votre responsable. C'est lui qui les garde ? L'inspection du travail répond gratuitement.",
  },
  {
    words: ["sans être pointé", "sans être pointée", "sans pointer", "sans que je pointe"],
    when: (asked) => / (?:pointer|depointer) .*(?:continue\w*|rester|avant d avoir fini) /.test(asked),
    unless: ["comment", "oublié", "parti", "partie"],
    text: "Toute heure travaillée doit être comptée et payée. Pointez votre vraie arrivée et votre vrai départ. On vous l'interdit ? Notez vos heures chaque jour et gardez les messages. L'inspection du travail vous renseigne gratuitement.",
    guide: "voir-mes-heures",
  },
  {
    // alcool-info-service.fr et sante.fr, lus le 30/12/2026.
    words: [
      "problème d'alcool",
      "problème avec l'alcool",
      "problème avec la boisson",
      "souci avec la boisson",
      "souci avec l'alcool",
      "arrêter de boire",
      "je me drogue",
      "arrêter la drogue",
    ],
    when: (asked) =>
      / je (?:sui|devien) (?:alcoolique|toxicomane|accro (?:a |au )(?:la |l )?(?:alcool|drogue|cocaine|coke|cannabi)s?) /.test(
        asked,
      ) ||
      / je (?:boi|picole) (?:de l alcool |du vin )?(?:trop|beaucoup|avant|pendant|tou|en cachette) /.test(asked) ||
      / (?:je (?:prend|sniffe|consomme|fume)|j ai (?:pri|consomme|fume)) (?:de la |du |de l |un |de )?(?:drogue|cocaine|coke|heroine|crack|cannabi|shit|beuh|joint|ecstasy|mdma)s? /.test(
        asked,
      ) ||
      / (?:sortir de|decrocher|sevrer|addiction|dependant\w*) .*(?:drogue|alcool|cocaine|cannabi|boisson) /.test(asked),
    unless: ["collègue", "client", "café", "eau", "thé", "soda", "coca", "poubelle"],
    text: "Vous pouvez en parler sans être jugé, sans donner votre nom : alcool, 0 980 980 930 ; drogues, 0 800 23 13 13, tous les jours de 8 h à 2 h. Votre médecin et la médecine du travail gardent le secret. En danger, appelez le 15.",
  },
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
    when: (asked) =>
      / retraite /.test(asked) &&
      / (?:je (?:par|veu|voudrai|prend)|(?:ma|mon depart a la) retraite|partir|prendre) /.test(asked) &&
      !/ (?:cotisation\w*|cotise\w*|chef|collegue|patron|point) /.test(asked),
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
      / (?:refuse\w*|veut pas|accepte pas) .*arret(?: maladie| de travail)? /.test(asked) &&
      !/ (?:accident|conge|vacance|payer|paye) /.test(asked),
    text: "Votre responsable ne peut pas refuser un arrêt signé par un médecin. Envoyez-le sous 48 heures, à lui et à la Sécurité sociale, puis restez chez vous. On insiste pour que vous veniez ? Gardez les messages.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    words: [],
    when: (asked) => / (?:nettoyer|laver|faire) .*(?:toilette|wc|sanitaire)s? /.test(asked),
    unless: ["quand", "fréquence", "noter", "note", "cocher", "fini", "laver les mains"],
    text: "Le ménage peut faire partie de votre travail : regardez votre contrat. Demandez des gants et des produits, ils sont fournis. Lavez-vous les mains et changez de tablier avant de revenir en cuisine.",
    guide: "voir-mon-contrat",
  },
  {
    words: [],
    when: (asked) => / (?:collegue|cuisinier|serveur|serveuse|plongeur|chef) (?:sent|pue) /.test(asked),
    unless: ["alcool", "vin", "gaz", "brûlé", "client", "cannabis", "drogue", "shit", "joint"],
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
  {
    words: ["bulletin a une erreur", "fiche de paie a une erreur", "erreur dans mon bulletin", "erreur dans ma paie"],
    text: "Notez ce qui ne va pas et comparez avec vos heures, puis montrez-le à votre responsable. Une vraie erreur se corrige sur la paie suivante, ou tout de suite si vous le demandez. Vous avez 3 ans pour réclamer un salaire.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:metro|train|rer|bu|bus|tram|transport)s? /.test(asked) &&
      / (?:greve|panne|bloque\w*|arrete) /.test(asked) &&
      !/ (?:livraison|livreu\w*|s arrete ou|arrete ou) /.test(asked),
    text: "Prévenez votre responsable dès que vous le savez, et dites à quelle heure vous pensez arriver. Gardez le justificatif de retard du transporteur. Les heures non faites peuvent ne pas être payées, mais un retard prouvé ne mérite pas de sanction.",
    guide: "prevenir-dun-retard",
  },
  {
    words: [],
    when: (asked) =>
      / allergene\w* /.test(asked) || (/ (?:client|cliente|table) /.test(asked) && / allergi\w* /.test(asked)),
    text: "Ne devinez jamais : demandez la fiche du plat à la cuisine ou à votre responsable, puis répondez au client. Un doute ? Dites-lui de ne pas prendre ce plat. Il gonfle ou respire mal : appelez le 15.",
  },
  {
    words: [],
    when: (asked) =>
      / combien .*(?:gagner|toucher|avoir) .*(?:mois?|paie|salaire) /.test(asked) ||
      // « ce mois », « à la fin du mois » sont retirés avant la recherche.
      / combien (?:est ce que )?je vai (?:gagner|toucher) /.test(asked) ||
      / je vai (?:avoir|toucher|gagner) combien /.test(asked),
    unless: ["congé", "jours", "repos", "pourboire", "pourboires"],
    text: "ALTAIR ne calcule pas votre salaire net. Regardez vos heures du mois et votre dernière fiche de paie : le montant y ressemble, sauf heures en plus, absence ou acompte. Votre responsable peut vous donner une estimation.",
    guide: "voir-mes-heures",
  },
  {
    words: ["chèque vacances", "chèques vacances"],
    unless: ["client", "clients", "payer", "table"],
    text: "C'est votre employeur qui décide d'en proposer, et souvent il en paie une partie. Demandez à votre responsable si le restaurant y participe. ALTAIR ne les gère pas.",
  },
  {
    words: ["suis-je déclaré", "suis-je déclarée", "je suis bien déclaré", "savoir si je suis déclaré"],
    text: "Demandez à votre responsable l'accusé de la déclaration d'embauche, la DPAE : il doit vous la montrer. Vous pouvez aussi regarder vos employeurs sur votre compte ameli ou mesdroitssociaux.gouv.fr. Rien n'y est ? L'inspection du travail répond gratuitement.",
  },
  {
    words: ["avoir le chômage", "droit au chômage", "toucher le chômage", "inscrire au chômage"],
    unless: ["démissionner", "démission"],
    text: "Il faut en général avoir travaillé 6 mois (5 pour une première fois) et ne pas avoir démissionné. Demandez l'attestation France Travail à votre responsable le dernier jour, puis inscrivez-vous sur francetravail.fr dans les 12 mois.",
  },
  {
    words: ["refuser de signer", "obligé de signer", "obligée de signer"],
    unless: ["avertissement", "sanction", "blâme"],
    text: "Vous n'êtes jamais obligé de signer tout de suite. Lisez, posez vos questions, et demandez une copie. Pour vos heures, dites ce qui est faux avant de signer. Une lettre de sanction signée veut dire reçue, pas acceptée.",
    guide: "signer-un-document",
  },
  {
    words: ["certificat de travail"],
    text: "Votre employeur vous le remet le dernier jour du contrat, avec le solde de tout compte et l'attestation France Travail. Encore dans l'équipe ? Une attestation d'emploi suffit : elle se fait ici.",
    guide: "faire-mon-attestation-employeur",
  },
  {
    words: ["responsable ne répond pas", "chef ne répond pas", "patron ne répond pas"],
    unless: ["congé", "demande", "acompte"],
    text: "Pour aujourd'hui, appelez le restaurant ou un collègue du même service. Pour le reste, écrivez un message daté et gardez-le. Une question de paie ou de contrat reste sans réponse ? L'inspection du travail répond gratuitement.",
  },
  {
    // Convention des hôtels, cafés, restaurants : mêmes durées que `rules.ts`. Tour 257.
    words: [],
    when: (asked) =>
      longueJournee(asked) &&
      / (?:travaill\w*|bosse\w*|fait|faire|journee|jour|enchaine\w*|suite) /.test(asked) &&
      !/ (?:repo|semaine|moi|pause|conge) /.test(asked),
    unless: ["commence", "commencer", "finis", "fini", "arrive", "rendez-vous", "retard", "à 12 h", "à 14 h", "à 15 h"],
    text: "En une seule journée, c'est trop : au restaurant, le maximum est de 11 h en cuisine, 11 h 30 en salle, et 8 h avant 18 ans. Comparez avec « Mes heures », puis parlez-en à votre responsable. L'inspection du travail renseigne gratuitement.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:feries?|14 juillet|15 aout|11 novembre|8 mai|25 decembre|1er janvier|noel|lundi de (?:paque|pentecote)|ascension|toussaint) /.test(
        asked,
      ) && / (?:paye\w*|paie|double|majore\w*) /.test(asked),
    unless: ["congé", "congés"],
    text: "Le 1er mai travaillé est payé double : c'est la loi. Pour les autres, la convention des restaurants donne en général un jour de repos ou de paie en plus, après un an d'ancienneté. Demandez à votre responsable.",
    guide: "voir-mes-heures",
  },
  {
    words: ["client agressif", "client est agressif", "cliente agressive", "client violent", "client est violent"],
    text: "Restez calme, gardez vos distances et appelez votre responsable : ce n'est pas à vous de régler cela seul. Il menace, casse ou frappe ? Mettez-vous à l'abri et appelez le 17. Notez ensuite l'heure et les témoins.",
  },
  {
    words: ["veut mon mot de passe", "demande mon mot de passe", "donner mon mot de passe", "donné mon mot de passe"],
    unless: ["wifi", "tablette", "application", "appli", "altair", "site", "ordinateur"],
    text: "Ne le donnez à personne, même à votre responsable : il n'en a pas besoin, il a son propre accès. Votre mot de passe ouvre vos papiers et signe vos heures. Déjà donné ? Changez-le tout de suite.",
    guide: "changer-mon-mot-de-passe",
  },
  {
    words: ["récup", "récupération", "récupérer mes heures"],
    unless: [
      "mot de passe",
      "compte",
      "téléphone",
      "demander",
      "poser",
      "prendre",
      "clé",
      "clés",
      "colis",
      "carton",
      "affaires",
      "marchandise",
    ],
    text: "Une « récup », c'est du repos à la place d'heures en plus payées : 1 heure en plus donne un peu plus d'1 heure de repos. Demandez à votre responsable ce qui est prévu, et regardez votre compteur d'heures.",
    guide: "voir-mes-heures",
  },
  {
    // Quelqu'un attend devant la porte ; « fermé lundi ? » demande le planning.
    words: ["personne pour m'ouvrir", "personne n'ouvre", "personne n'est là pour ouvrir"],
    when: (asked) =>
      / (?:arrive|devant|dehor|attend|la porte) /.test(asked) &&
      / (?:resto|restaurant|porte) (?:\w+ ){0,2}(?:ferme|fermee) /.test(asked),
    unless: ["congé", "férié", "vacances", "vestiaire", "frigo"],
    text: "Regardez d'abord votre planning : l'heure a peut-être changé. Puis appelez votre responsable. Envoyez-lui aussi un message avec l'heure de votre arrivée : c'est votre preuve si le temps d'attente doit être compté.",
    guide: "voir-mon-planning",
  },
  {
    // INRS : travail au froid. La réponse sur les chaussures ne parlait pas du froid.
    words: ["froid dans la chambre froide", "froid dans la chambre négative", "froid dans le congélateur"],
    unless: ["pas assez", "plus", "produit"],
    text: "Votre employeur doit fournir gratuitement une veste chaude et des gants : demandez-les. Restez peu de temps à l'intérieur, et sortez vous réchauffer. Dites toujours à quelqu'un que vous y entrez, et vérifiez que la porte s'ouvre de l'intérieur.",
  },
  {
    when: (asked) =>
      / (?:comptable|cabinet) /.test(asked) &&
      (/ (?:heure|absence|ferie|paie|paye) (?:\w+ ){0,3}?(?:envoye|transmi|partie|parti)\w* /.test(asked) ||
        / (?:envoye|transmi)\w* (?:\w+ ){0,2}?(?:heure|absence|ferie|paie|paye|quoi) /.test(asked)),
    words: [],
    text: "Ouvrez « Mes heures » et descendez à « Ma paie » : vos heures, vos jours fériés travaillés et vos absences envoyés au cabinet y sont, avec leurs dates. Une erreur ? Dites-le à votre responsable avant la paie.",
    guide: "voir-mes-heures",
  },
  {
    when: (asked) => / vinaigre /.test(asked) && / (?:desinfectant|desinfecter|desinfecte|desinfection) /.test(asked),
    words: [],
    text: "Non : le vinaigre nettoie et enlève le calcaire, il ne remplace pas un désinfectant. Prenez le produit du plan de nettoyage. Jamais de vinaigre avec de la javel : le gaz est dangereux.",
  },
  {
    // Un signe douteux l'emporte toujours sur « oui, s'il a été gardé au froid ».
    when: (asked) => cookedYesterday(asked) && DOUBTFUL.test(asked),
    words: [],
    text: "Ne le goûtez pas et ne le servez pas. Un plat resté hors du froid, qui sent ou qui a changé d'aspect se jette, même bien réchauffé. Mettez-le à part et prévenez tout de suite votre responsable.",
  },
  {
    when: (asked) => cookedYesterday(asked) && !DOUBTFUL.test(asked),
    words: [],
    text: "Oui, s'il a été refroidi vite, de 63 à 10 °C en moins de 2 heures, gardé au froid avec une étiquette, et jamais servi. Réchauffez-le vite, à 63 °C au moins. Un doute ? Jetez et prévenez votre responsable.",
  },
  {
    when: (asked) =>
      / (?:payer|regler|paie) /.test(asked) && / espece /.test(asked) && / (?:fournisseur|livreur) /.test(asked),
    words: [],
    text: "Demandez d'abord à votre responsable : ne sortez rien de la caisse sans son accord. Il est d'accord ? Gardez la facture ou un reçu signé avec le montant et la date, et donnez-le-lui.",
  },
];
