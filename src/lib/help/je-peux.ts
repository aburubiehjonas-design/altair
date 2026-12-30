/**
 * « Je peux… ? » : la permission demandée avant de faire (tour 266). Placées après les autres réponses : elles ne sortent que
 * si rien de plus précis n'existe. Chaque règle nomme le geste ET ce qu'il touche.
 */
import type { Answer } from "./index";

const has = (asked: string, ...all: RegExp[]) => all.every((re) => re.test(asked));

/** Mon espace : hygiène, sécurité et droits, dits à celui qui a le produit en main. */
export const JE_PEUX_SALARIE: readonly Answer[] = [
  {
    when: (a) =>
      has(
        a,
        / (?:resservir|reservir|reutiliser|redonner) /,
        / (?:pain|beurre|sauce|corbeille|cornichon|olive|plat|assiette|accompagnement|garniture) /,
      ) && !/ (?:chaud|rechauffer|commande|stock|carte|menu) /.test(a),
    words: [],
    text: "Non : ce qui a été posé devant un client ne se ressert pas, même s'il n'y a pas touché. Pain, beurre, sauce : on jette. Un petit pot ou un sachet encore fermé peut resservir, s'il est propre et à la bonne date.",
  },
  {
    when: (a) => has(a, / (?:recongeler|recongele|recongeles?|remettre au congelateur|remettre au congelo) /),
    words: [],
    text: "Non : un produit décongelé ne se recongèle pas, même encore froid. Gardez-le au frigo et utilisez-le avant la date écrite sur son étiquette. Un doute sur le froid ? Demandez à votre responsable.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:decongeler|decongele|degeler) /,
        / (?:plan de travail|table|eau chaude|dehor|soleil|radiateur|temperature ambiante|evier|air libre) /,
      ),
    words: [],
    text: "Non : dehors ou dans l'eau chaude, les microbes se multiplient avant que le milieu dégèle. Mettez le produit au frigo la veille, dans un bac, sous les aliments prêts à manger. Pressé ? Demandez à votre responsable.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:dlc|date limite|date) /,
        / (?:hier|avant hier|la veille|passee|depassee) /,
        / (?:cuire|cuisiner|servir|utiliser|manger|garder|vendre) /,
      ) && !/ (?:contrat|conge|papier|fiche|planning|acompte|absence) /.test(a),
    words: [],
    text: "Non : après « à consommer jusqu'au », même d'un jour, on ne cuit pas et on ne sert pas. Mettez le produit à part et dites-le à votre responsable. Cuire ne retire pas tous les dangers.",
  },
  {
    when: (a) => has(a, / oeuf /, / (?:fele|felee|casse|cassee|fendu|fendue|sale) /),
    words: [],
    text: "Non : un œuf fêlé, cassé ou sale se jette, car les microbes entrent par la coquille. Ne lavez pas les œufs. Lavez-vous les mains après, et nettoyez ce qui a coulé.",
  },
  {
    when: (a) => has(a, / (?:manger|finir|gouter) /, / (?:reste|assiette) /, / (?:client|cliente|table) /),
    words: [],
    text: "Non : une assiette revenue de salle se vide à la poubelle, on n'y goûte pas. Vous avez faim ? Demandez à votre responsable ce que l'équipe peut manger, et quand.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:emporter|emmener|prendre|ramener) /,
        / (?:reste|nourriture|manger|plat|pain|invendu) /,
        / (?:chez moi|a la maison|pour moi) /,
      ),
    words: [],
    text: "Demandez d'abord : sans accord, même un reste peut être pris pour un vol. Votre responsable est d'accord ? Emportez-le bien froid, dans une boîte propre, et mangez-le le jour même. Jamais une assiette revenue de salle.",
  },
  {
    when: (a) =>
      has(a, / (?:travailler|travaille|extra|bosser) /, / (?:arret maladie|en arret|mon arret|pendant mon arret) /),
    words: [],
    text: "Non : pendant un arrêt maladie, on ne travaille nulle part, même ailleurs, même quelques heures. La Sécurité sociale peut vous demander de tout rembourser. Vous allez mieux ? Voyez votre médecin avant de reprendre.",
  },
  {
    when: (a) => has(a, / 1[4-7] ans? /, / (?:deu emploi|deu employeur|autre travail|autre boulot|travailler ailleur) /),
    words: [],
    text: "C'est possible à 16 ou 17 ans, avec l'accord de vos parents. En tout, pas plus de 8 heures par jour et 35 heures par semaine, et 12 heures de repos entre deux journées. Prévenez vos deux responsables.",
  },
  {
    when: (a) => has(a, / gouter /, / (?:sent|odeur|bizarre|dehor|reste|mauvai|tourne) /),
    words: [],
    text: "Non, on ne goûte jamais un produit douteux : un aliment dangereux n'a pas toujours mauvais goût. Mettez-le à part, ne le servez pas et prévenez votre responsable. Dans le doute, on jette.",
  },
  {
    when: (a) => has(a, / gouter /, / doigt /),
    words: [],
    text: "Non : prenez une cuillère propre à chaque fois, et ne la remettez jamais dans le plat. Vous l'avez fait ? Dites-le, et lavez-vous les mains.",
  },
  {
    when: (a) => has(a, / gouter /, / enceinte /),
    words: [],
    text: "Pas tout : évitez l'alcool, la viande et le poisson crus ou fumés, la charcuterie, les œufs crus et le fromage au lait cru. Demandez à un collègue de goûter à votre place : on ne peut pas vous le reprocher.",
  },
  {
    when: (a) => has(a, / (?:dose|doser|dosage|dilution) /, / (?:produit|javel|desinfectant|nettoyant|degraissant) /),
    words: [],
    text: "La dose est écrite sur l'étiquette du bidon ou sur l'affiche près de l'évier. Trop de produit reste sur les surfaces, pas assez ne nettoie pas. Mettez des gants, ne mélangez jamais deux produits, et demandez en cas de doute.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:poulet|viande|poisson) (?:cru|crue) /,
        / (?:au dessu|dessu|a cote|avec) /,
        / (?:salade|legume|dessert|cuit|cuite|fromage|frigo) /,
        / (?:ranger|range|mettre|poser|stocker) /,
      ),
    words: [],
    text: "Non : le cru se range en bas, fermé, et ce qui est prêt à manger au-dessus. Sinon le jus coule dessus. C'est déjà arrivé ? Mettez de côté ce qui a été touché, nettoyez, et dites-le à votre responsable.",
  },
  {
    when: (a) => has(a, / rechauffer /, / (?:deu foi|plusieur foi|une deuxieme foi|une seconde foi) /),
    words: [],
    text: "Non : un plat se réchauffe une seule fois. Ce qui reste après se jette. La prochaine fois, réchauffez seulement la quantité qu'il faut, vite, à 63 °C au moins.",
  },
  {
    when: (a) => has(a, / javel /, / (?:eau chaude|chaude) /),
    words: [],
    text: "Non : la javel se met dans de l'eau froide, et seule. Avec de l'eau chaude, elle marche moins bien et pique les yeux et la gorge. Suivez la dose de l'étiquette, aérez, puis rincez.",
  },
  {
    when: (a) => has(a, / (?:javel|desinfectant) /, / (?:legume|salade|fruit|herbe|fraise) /),
    words: [],
    text: "Pas celle du ménage. Lavez à l'eau potable froide, plusieurs fois. Pour désinfecter, il faut un produit fait pour les légumes, à la dose et au temps de l'étiquette, puis un bon rinçage. Demandez lequel à votre responsable.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:bague|alliance|bracelet|(?:une|la|ma|sa) montre|bijou|boucle d oreille|verni|fau ongle|ongle) /,
        / (?:porter|garder|mettre|avoir|cuisine|travailler|droit) /,
      ) && !/ (?:client|perdu|perdue|trouve|vole) /.test(a),
    words: [],
    text: "En cuisine, on retire bagues, montre et bracelets, et les ongles restent courts, sans vernis : ils gardent les saletés et peuvent tomber dans un plat. Une alliance lisse est souvent acceptée. En salle, demandez la règle de la maison.",
  },
  {
    when: (a) =>
      has(a, / (?:basket|chaussure|sandale|claquette|croc|talon) /, / (?:cuisine|travailler|porter|service|plonge) /) &&
      !/ (?:client|paye|paie|rembours\w*|achet\w*) /.test(a),
    words: [],
    text: "En cuisine et à la plonge, il faut des chaussures fermées qui ne glissent pas et protègent des brûlures et des couteaux : des baskets ne suffisent pas. Si elles sont obligatoires, c'est l'employeur qui les fournit. Demandez-les.",
  },
  {
    when: (a) =>
      has(a, / (?:poele|casserole|cocotte|moule) /, / (?:rayee|raye|abimee|abime|ecaillee|ecaille|decollee|noircie) /),
    words: [],
    text: "Si le revêtement s'écaille ou part en morceaux, non : il peut finir dans le plat. Mettez-la de côté et dites-le à votre responsable. De petites traces, sans rien qui se décolle ? Demandez-lui avant de vous en servir.",
  },
  {
    when: (a) =>
      has(a, / (?:debrancher|eteindre|couper|arreter) /, / (?:frigo|congelateur|chambre froide|vitrine) /) &&
      !/ (?:feu|fume|fumee|etincelle|sonner|sonne|alarme|bip|biper) /.test(a),
    words: [],
    text: "Seulement si votre responsable est d'accord. Mettez d'abord les produits dans un autre frigo froid, puis débranchez, nettoyez et rebranchez. Ne remettez rien dedans avant que la bonne température soit revenue.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:servir|resservir|donner|encore|autre|veut|vendre) /,
        / (?:client|cliente|table|il|elle|homme) /,
        / (?:ivre|bourre|bourree|soul|saoul|trop bu) /,
        / (?:biere|vin|verre|alcool|cocktail|boire|whisky) /,
      ),
    words: [],
    text: "Non : il est interdit de servir de l'alcool à quelqu'un qui est déjà ivre. Proposez de l'eau ou un café, restez calme et prévenez votre responsable. Il veut conduire ? Appelez un taxi. Il menace ? Appelez le 17.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:enfant|mineur|1[0-7] ans?|ado|adolescent|jeune) /,
        / (?:alcool|biere|vin|cocktail|champagne|cidre) /,
      ) &&
      / (?:servir|donner|gouter|boire|veut|veu|demande|commande|vendre|peu|droit) /.test(a) &&
      !/ (?:san alcool|formation|menu enfant) /.test(a),
    words: [],
    text: "Non : on ne sert jamais d'alcool avant 18 ans, même une gorgée, même si les parents sont d'accord. Demandez une pièce d'identité au moindre doute. Le client insiste ? Appelez votre responsable.",
  },
  {
    when: (a) =>
      has(a, / (?:photo|photographier|filmer|video) /, / (?:client|cliente|chef|patron|responsable|collegue) /) &&
      !/ (?:profil|envoyer|envoie|responsable a|(?:client|cliente) a pri|me film\w*|m a film\w*|me prend) /.test(a),
    words: [],
    text: "Pas sans son accord, et jamais pour la mettre en ligne. Vous voulez prouver un problème au travail ? Notez plutôt la date, l'heure, les faits et les témoins, puis appelez l'inspection du travail : c'est gratuit.",
  },
  {
    // L3123-10 (temps partiel) ; heures supplémentaires demandées par l'employeur.
    when: (a) =>
      has(
        a,
        / refuser /,
        / (?:heure de plu|heure sup\w*|heure en plu|rester plu tard|heure complementaire|finir plu tard) /,
      ),
    words: [],
    text: "À temps plein, l'employeur peut demander des heures en plus : elles sont payées plus cher. À temps partiel, vous pouvez refuser si on vous prévient moins de 3 jours avant, ou si cela dépasse ce que prévoit le contrat.",
  },
  {
    // L4131-1 et L4131-3 : droit de retrait.
    when: (a) =>
      has(
        a,
        / (?:quitter|arreter|refuser|partir) /,
        / (?:peur|danger|dangereu|dangereuse|risque) /,
        / (?:poste|machine|travail|travailler|cuisine) /,
      ) && !/ (?:demission|contrat|perdre) /.test(a),
    words: [],
    text: "Oui, si vous pensez être en danger grave tout de suite : prévenez aussitôt votre responsable et mettez-vous à l'abri. On ne peut pas vous punir pour cela. Dites ce qui est dangereux, et écrivez-le ensuite.",
  },
];

/** Aide du responsable : ce que la loi permet ou non. */
export const JE_PEUX_GERANT: readonly Answer[] = [
  {
    when: (a) =>
      has(a, / (?:refuser|interdire|virer) /, / (?:voile|voilee|foulard|kippa|turban) /) &&
      !/ (?:salarie|salariee|serveuse|employee|candidate|equipe) /.test(a),
    words: [],
    gerant: true,
    text: "Non : refuser une cliente à cause de son voile, ou un client à cause de sa religion, est une discrimination, punie par la loi. Vous pouvez refuser quelqu'un qui est ivre, violent ou qui dérange les autres.",
  },
  {
    // L1331-2 : lu sur code.travail.gouv.fr le 30/12/2026.
    when: (a) =>
      has(
        a,
        / (?:retenir|retirer|enlever|deduire|payer|rembourser|amende) /,
        / (?:amende|vaisselle|casse|cassee|assiette|verre|ecart de caisse|erreur de caisse) /,
        / (?:salaire|salarie|serveur|serveuse|equipe|paie|faire payer|employe) /,
      ) && !/ (?:client|cliente|assurance|fournisseur|tresor|police|urssaf) /.test(a),
    words: [],
    gerant: true,
    text: "Non : les amendes et les retenues pour punir sont interdites, même si le contrat les prévoit. Casse et écart de caisse restent à votre charge. Cela se répète ? Parlez-en avec la personne, puis avertissez-la par écrit.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:faire travailler|faire venir|travailler|venir) /,
        / (?:en arret|arret maladie|arret de travail) /,
        / (?:salarie|salariee|serveur|serveuse|cuisinier|cuisiniere|employe|quelqu un|commi|plongeur) /,
      ) && !/ (?:remplac\w*|ailleur|autre|reprend|reprendre|apre|fin de) /.test(a),
    words: [],
    gerant: true,
    text: "Non, même s'il est d'accord et même une heure : pendant l'arrêt, son contrat est en pause. Vous risquez une condamnation, et lui de rembourser ses indemnités. Il veut revenir plus tôt ? Son médecin doit d'abord l'écrire.",
    guide: "trouver-un-remplacant",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:lire|regarder|ouvrir|surveiller) /,
        / (?:message|mail|sms|telephone|whatsapp) /,
        / (?:salarie|salariee|serveur|serveuse|employe|equipe|cuisinier) /,
      ) && !/ (?:altair|recu|recue|envoye|ou|mon equipe|repondre) /.test(a),
    words: [],
    gerant: true,
    text: "Pas ses messages personnels : c'est sa vie privée, même sur un téléphone du restaurant. Vous pouvez lire ce qui est écrit pour le travail sur un compte du restaurant. Un doute sérieux ? Voyez un avocat avant de lire quoi que ce soit.",
  },
  {
    // L1225-1 : aucune recherche d'information sur une grossesse.
    when: (a) =>
      has(a, / (?:demander|exiger|faire) /, / (?:test de grossesse|si elle est enceinte|enceinte a l embauche) /),
    words: [],
    gerant: true,
    text: "Non : vous ne pouvez ni demander un test, ni chercher à savoir si elle est enceinte. Elle vous l'annonce quand elle veut, et peut ne rien dire à l'embauche.",
  },
  {
    when: (a) => has(a, / casier /, / (?:judiciaire|vierge) /),
    words: [],
    gerant: true,
    text: "En général, non. C'est possible seulement si le poste le justifie vraiment, et vous ne pouvez pas en garder une copie. Pour un serveur ou un cuisinier, demandez plutôt ses certificats de travail et, avec son accord, appelez les anciens employeurs.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:promesse|annuler une embauche|annuler l embauche|revenir sur l embauche) /,
        / (?:embauche|annuler|retirer|signee) /,
      ) && !/ (?:dpae|faire une promesse|modele) /.test(a),
    words: [],
    gerant: true,
    text: "Une promesse signée qui donne le poste, le salaire et la date vaut un contrat : l'annuler peut coûter autant qu'un licenciement sans raison. Une simple offre, pas encore acceptée, se retire après le délai annoncé. Appelez un avocat avant.",
  },
  {
    when: (a) => has(a, / (?:embaucher|recruter|contrat) /, / san (?:periode d )?essai /),
    words: [],
    gerant: true,
    text: "Oui, elle n'est jamais obligatoire. Mais sans elle, vous ne pourrez vous séparer que par un licenciement ou un accord. Si vous en voulez une, elle doit être écrite dans le contrat signé dès le départ.",
    guide: "faire-signer-un-contrat",
  },
  {
    // DRAAF Occitanie, « Je suis restaurateur et j'ai mis en place un poulailler », lu le 30/12/2026.
    when: (a) => has(a, / oeuf /, / (?:me poule|mes poule|poulailler|mon jardin|du voisin|d un ami|la ferme) /),
    words: [],
    gerant: true,
    text: "Non : les œufs servis au restaurant doivent venir d'un centre d'emballage agréé, avec leur code. Vos poules ou celles d'un voisin, c'est pour la maison. Seule exception : la ferme-auberge, tenue par un agriculteur.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:facturer|faire payer|debiter|encaisser) /,
        / (?:no show|pas venu|pas venue|absent|absente|jamai venu|ne vient pas|vient pas) /,
      ) && !/ (?:salarie|serveur|serveuse|extra|livreur) /.test(a),
    words: [],
    gerant: true,
    text: "Seulement si le client l'a accepté en réservant : un acompte versé, ou une carte donnée avec le montant écrit avant. Sinon, vous ne pouvez rien réclamer. Pour la suite, appelez les grandes tables la veille.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:changer|modifier|refaire|repousser|corriger) /,
        / (?:date|dlc) /,
        / (?:etiquette|produit|dlc|barquette) /,
      ) && !/ (?:erreur|faute|trompe|livraison|commande|imprimante|format|fausse|fau) /.test(a),
    words: [],
    gerant: true,
    text: "Jamais pour garder un produit plus longtemps : c'est une tromperie, et un risque pour vos clients. L'étiquette porte une erreur ? Annulez-la et refaites-la avec la vraie date d'ouverture ou de fabrication.",
    guide: "annuler-une-etiquette",
  },
  {
    when: (a) =>
      has(a, / (?:bruler|brule) /, / (?:carton|dechet|poubelle|papier|cagette|palette) /) &&
      !/ (?:ca|feu|cuisine|reserve|aide|vite) /.test(a),
    words: [],
    gerant: true,
    text: "Non : brûler des déchets dehors est interdit, même dans votre cour. Aplatissez les cartons et mettez-les au tri : c'est obligatoire. Trop de volume ? Demandez à la mairie ou à un collecteur.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:acheter|course) /,
        / (?:supermarche|lidl|leclerc|carrefour|grande surface|magasin|marche) /,
        / (?:restaurant|resto|cuisine|servir) /,
      ) && !/ (?:mieu|cher|part de marche|bon marche) /.test(a),
    words: [],
    gerant: true,
    text: "Oui. Demandez une facture au nom du restaurant, pour la comptabilité et la TVA. Transportez le frais dans une glacière, vérifiez les dates en arrivant, et gardez les étiquettes : vous devez pouvoir dire d'où vient chaque produit.",
  },
  {
    when: (a) => has(a, / (?:servir|vendre) /, / alcool /, / san (?:nourriture|repa|manger|plat) /),
    words: [],
    gerant: true,
    text: "Avec une licence restaurant, non : l'alcool se sert seulement avec un repas. Avec une licence III ou IV, oui. Regardez laquelle est écrite sur votre récépissé de la mairie.",
    guide: "ranger-les-papiers-du-restaurant",
  },
];
