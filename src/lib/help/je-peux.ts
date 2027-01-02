/**
 * « Je peux… ? », « j'ai le droit ? », « c'est grave si… ? » : la permission ou le doute (tours 266 et 267). Placées après les autres réponses : elles ne sortent que
 * si rien de plus précis n'existe. Chaque règle nomme le geste ET ce qu'il touche.
 */
import type { Answer } from "./index";

/** Quelqu'un va mal, une alarme sonne, quelque chose brûle : une permission ne se donne plus (contre-audit de la 3123). */
const VA_MAL =
  / (?:vomi\w*|touss\w*|nausee|vertige|malaise|evanoui\w*|conscience|inconscient\w*|saigne\w*|sang|fievre|diarrhee|etouff\w*|suffoqu\w*|gonfl\w*|respire\w*|convuls\w*|alarme|fumee|flamme|incendie|tete qui tourne|mal (?:a|au|aux) (?:la |l )?(?:tete|crane|ventre|gorge|yeux?|coeur|poitrine|estomac)|(?:brule|pique) (?:le|la|aux) (?:yeux?|gorge|peau|nez)|a pri(?: feu)?(?= $)|a pri feu) /;

export const has = (asked: string, ...all: RegExp[]) => !VA_MAL.test(asked) && all.every((re) => re.test(asked));

/** Mon espace : hygiène, sécurité et droits, dits à celui qui a le produit en main. */
export const JE_PEUX_SALARIE: readonly Answer[] = [
  {
    // Un aliment mal cuit ET un signe : jamais « souvent, il ne se passe rien ».
    when: (a) =>
      / (?:mange|avale|goute) /.test(a) &&
      / (?:cru|crue|rose|pa cuit|pas cuit|mal cuit|perime|perimee|avarie|avariee) /.test(a) &&
      / (?:sang|fievre|vomi\w*|diarrhee|mal au ventre) /.test(a),
    words: [],
    text: "Appelez un médecin aujourd'hui, même si cela paraît passer. Du sang dans les selles, une forte fièvre, un malaise, un enfant ou une femme enceinte ? Appelez le 15 tout de suite. Dites ce qui a été mangé et quand, et prévenez votre responsable.",
  },
  {
    when: (a) =>
      has(a, / gaz /, / (?:oublie|laisse) /, / (?:eteindre|fermer|couper|allume) /) &&
      !/ (?:odeur|sent|ouvert) /.test(a),
    words: [],
    text: "Vous êtes parti ? Appelez tout de suite un responsable ou un collègue sur place, pour qu'on aille couper. Personne ? Appelez Urgence Sécurité Gaz au 0 800 47 33 33, gratuit, jour et nuit. Une odeur de gaz : n'entrez pas, n'allumez rien, appelez de dehors.",
  },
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
    when: (a) =>
      has(a, / 1[4-7] ans? /, / (?:deu emploi|deu employeur|autre travail|autre boulot|travailler ailleur) /),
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
      has(
        a,
        / (?:poele|casserole|cocotte|moule) /,
        / (?:rayee|raye|abimee|abime|ecaillee|ecaille|decollee|noircie) /,
      ) && !/ (?:declarer|signaler|racheter|remplacer|commander) /.test(a),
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
      !/ (?:profil|envoyer|envoie|responsable a|(?:client|cliente) a pri|voleur|vol|vole|plainte|police|me film\w*|m a film\w*|me prend) /.test(
        a,
      ),
    words: [],
    text: "Pas sans son accord, et jamais pour la mettre en ligne. Vous voulez prouver un problème au travail ? Notez plutôt la date, l'heure, les faits et les témoins, puis appelez l'inspection du travail : c'est gratuit.",
  },
  {
    // L3123-10 (temps partiel) ; heures supplémentaires demandées par l'employeur.
    when: (a) =>
      has(
        a,
        / (?:refuser|refuse|obligatoire|oblige|obligee) /,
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
  {
    when: (a) => has(a, / (?:pa|pas|oublie|jamai) (?:de )?(?:me )?(?:lave|laver) /, / main /),
    words: [],
    text: "Lavez-les tout de suite, au savon, trente secondes. Vous avez touché un plat prêt à manger, sans cuisson ? Mettez-le de côté et dites-le à votre responsable. Lavez-les après les toilettes, le cru, les poubelles et le téléphone.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:mange|avale|goute) /,
        / (?:poulet|viande hachee|steak hache|porc|volaille) /,
        / (?:rose|cru|crue|pa cuit|pas cuit|mal cuit|saignant) /,
      ) && !/ (?:client|cliente|enceinte|enfant|bebe) /.test(a),
    words: [],
    text: "Souvent, il ne se passe rien. Buvez de l'eau et surveillez deux ou trois jours. Fièvre, sang dans les selles, vomissements qui durent ou grande fatigue ? Appelez un médecin, ou le 15. Prévenez le travail avant de revenir.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:porte|frigo|chambre froide|congelateur|congelo) /,
        / (?:laisse|laissee|oublie|restee|reste|mal ferme|mal fermee) /,
        / (?:ouvert|ouverte|ferme|fermer|fermee) /,
      ) && !/ (?:restaurant|resto|cle|enferme|coince) /.test(a),
    words: [],
    text: "Fermez-la, regardez la température et notez l'heure. Dites à votre responsable depuis quand elle est restée ouverte : c'est lui qui décide de ce qu'on garde. N'inventez pas le relevé et ne servez rien de tiède.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:oublie|laisse) /,
        / (?:four|friteuse|feu|plaque|plancha|gazinier\w*) /,
        / (?:eteindre|eteint|fermer|ferme|couper|coupe|allume|allumee|ouvert) /,
      ) && !/ (?:odeur|fumee|flamme|brule|sent) /.test(a),
    words: [],
    text: "Vous êtes parti ? Appelez tout de suite un responsable ou un collègue sur place, pour qu'on aille couper. Personne ne répond ? Retournez-y si vous avez la clé. Odeur de gaz ou fumée ? N'entrez pas, ne touchez à aucun interrupteur, appelez le 18.",
  },
  {
    when: (a) =>
      has(a, / (?:trompe|erreur|oublie) /, / (?:addition|encaissement|encaisse|encaisser) /) &&
      !/ (?:altair|facture|fournisseur) /.test(a),
    words: [],
    text: "Dites-le tout de suite à votre responsable : il peut corriger la note en caisse. Le client est encore là ? Excusez-vous et montrez la bonne addition. Il est parti ? Notez l'heure, la table et le montant. Personne ne peut le retirer de votre salaire.",
  },
  {
    when: (a) => has(a, / (?:rendu|rendre|donne) /, / monnaie /, / (?:trop|erreur|trompe|pa assez|pas assez|mal) /),
    words: [],
    text: "Dites-le à votre responsable avant de fermer la caisse, avec l'heure et le montant. N'ajoutez pas votre argent pour cacher l'écart : une erreur dite tout de suite se comprend. Elle ne peut pas être retirée de votre salaire.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:servi|vendu|donne) /,
        / (?:plat|yaourt|viande|poisson|dessert|produit|sandwich|creme) /,
        / (?:perime|perimee|depasse|depassee) /,
      ),
    words: [],
    text: "Dites-le maintenant à votre responsable. Le client n'a pas fini ? Reprenez l'assiette et excusez-vous. Gardez l'emballage et l'étiquette, notez la table et l'heure. Le client se sent mal ? Appelez le 15.",
  },
  {
    // Code du travail, R4225-5.
    when: (a) =>
      has(a, / (?:asseoir|assoir|assise?|assi|siege|tabouret) /, / (?:droit|peu|travail|service|cuisine) /) &&
      !/ (?:client|cliente|table|reservation) /.test(a),
    words: [],
    text: "Oui, dans un moment calme : votre employeur doit prévoir un siège à votre poste ou tout près. Il n'y en a pas ? Demandez-le à votre responsable. Mal au dos ou enceinte ? Le médecin du travail peut le demander pour vous.",
  },
  {
    // Code du travail, R4225-2.
    when: (a) =>
      has(a, / boire /, / eau /, / (?:droit|service|travail|peu|cuisine) /) &&
      !/ (?:client|cliente|javel|table) /.test(a),
    words: [],
    text: "Oui, quand vous en avez besoin : votre employeur doit fournir de l'eau potable et fraîche. Buvez loin des aliments, dans un verre ou une gourde à vous, et relavez-vous les mains avant de reprendre.",
  },
  {
    when: (a) =>
      has(a, / (?:voile|foulard|kippa|turban|croix) /, / (?:porter|garder|mettre|droit|travail|travailler) /) &&
      !/ (?:client|cliente|perdu|perdue|trouve) /.test(a),
    words: [],
    text: "En principe, oui. L'employeur peut l'interdire pour l'hygiène ou la sécurité, ou si le règlement intérieur le prévoit pour ceux qui servent les clients. En cuisine : propre, attaché, changé chaque jour. On refuse ? Demandez la règle écrite.",
  },
  {
    when: (a) =>
      has(
        a,
        / parler /,
        / (?:arabe|anglai|chinoi|bengali|tamoul|espagnol|portugai|ma langue|turc|russe|wolof|bambara) /,
        / (?:droit|travail|cuisine|collegue|service) /,
      ) && !/ (?:client|cliente|appri\w*|apprendre|cour|traduire) /.test(a),
    words: [],
    text: "Oui, entre collègues et pendant la pause. Votre employeur peut demander le français quand le travail l'exige : consignes, sécurité, allergies, clients. Il ne peut pas vous punir juste pour votre langue.",
  },
  {
    when: (a) =>
      has(a, / (?:paye|payee|payer|salaire) /, / (?:malade|arret maladie|en arret) /) &&
      !/ (?:conge|accident|enfant) /.test(a),
    words: [],
    text: "Avec un arrêt de travail, la Sécurité sociale verse une partie du salaire, en général après 3 jours. Votre employeur complète si vous êtes là depuis assez longtemps. Sans arrêt du médecin, la journée n'est pas payée. Envoyez l'arrêt en 48 heures.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:medecin|dentiste|rendez vou medical|kine) /,
        / (?:pendant|heure de|sur) /,
        / (?:travail|service|shift) /,
      ) && !/ (?:accident|medecin du travail|visite|arret|blesse) /.test(a),
    words: [],
    text: "Demandez avant à votre responsable : s'il accepte, l'heure peut ne pas être payée. Essayez de prendre rendez-vous sur un repos. Vous n'allez pas bien maintenant ? Dites-le et partez : c'est différent. La visite du travail et les examens de grossesse sont payés.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:emmener|amener|ramener|venir avec) /,
        / (?:enfant|bebe|fil|fille) /,
        / (?:travail|cuisine|service|restaurant|resto) /,
      ) && !/ (?:client|cliente|reservation) /.test(a),
    words: [],
    text: "Non en cuisine : couteaux, huile et sols glissants sont dangereux, et l'assurance peut refuser de payer. Un problème de garde aujourd'hui ? Appelez votre responsable tout de suite pour changer l'heure ou poser une absence.",
  },
  {
    when: (a) =>
      has(a, / musique /, / (?:droit|ecouter|mettre|ecouteur|casque) /) &&
      !/ (?:client|cliente|sacem|salle|terrasse|restaurant|publi\w*) /.test(a),
    words: [],
    text: "C'est votre responsable qui décide. Jamais d'écouteurs en cuisine : vous n'entendriez pas « chaud devant », une alarme ou un collègue qui se blesse. Une petite enceinte, pas trop forte, est parfois acceptée.",
  },
  {
    when: (a) =>
      has(a, / (?:casier|(?:droit a un|pa de|pas de) vestiaire) /) &&
      !/ (?:judiciaire|vierge|vin|bouteille|perdu|cle|force|vole|fouiller|ouvrir|salarie) /.test(a),
    words: [],
    text: "Si vous devez vous changer au travail, votre employeur doit prévoir un endroit pour cela et une armoire qui ferme. Demandez-la à votre responsable. N'y laissez ni argent ni bijoux.",
  },
  {
    when: (a) =>
      has(a, / (?:dormir|dor|endormi|endormie|sieste) /, / (?:travail|service|cuisine|poste|pause) /) &&
      !/ (?:client|cliente|logement|reveille pa) /.test(a),
    words: [],
    text: "Pendant la pause, c'est votre temps. Pendant le service, cela peut vous être reproché, et c'est dangereux près du feu et des couteaux. Vous êtes épuisé ? Dites-le à votre responsable, et parlez-en à un médecin : trop d'heures n'est pas normal.",
  },
  {
    when: (a) =>
      has(
        a,
        / client\w* /,
        / (?:mange|avale) /,
        / (?:poulet|porc|steak hache|viande hachee|volaille) /,
        / (?:cru|crue|rose|pa cuit|pas cuit) /,
      ),
    words: [],
    text: "Excusez-vous, reprenez l'assiette et prévenez la cuisine et votre responsable. Notez la table et l'heure. Le client est enceinte, âgé, fragile, ou c'est un enfant ? Dites-lui d'appeler un médecin sans attendre. Il est malade ? Appelez le 15.",
  },
  {
    when: (a) => has(a, / droit a une tenue | (?:donne|fourni|fournit|paye) (?:pa |pas )?(?:ma|la|une|de) tenue /),
    words: [],
    text: "Si le restaurant vous impose une tenue, c'est à lui de la fournir et de payer son entretien. Ce qui vous protège, comme des gants ou des chaussures de sécurité, est toujours gratuit. Rien reçu ? Demandez à votre responsable.",
  },
  {
    when: (a) => has(a, / droit .*(?:conge|vacance)s? .*(?:apre|au bout d) /),
    words: [],
    text: "Oui, dès l'embauche : vous avez gagné 2,5 jours par mois travaillé, et vous pouvez demander ceux-là. C'est votre employeur qui accepte les dates. Regardez votre solde sur la page « Absences ».",
    guide: "demander-une-absence",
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
      ) &&
      !/ (?:erreur|faute|trompe|illisible|effacee|abimee|livraison|commande|imprimante|format|fausse|fau) /.test(a),
    words: [],
    gerant: true,
    text: "Jamais pour garder un produit plus longtemps : c'est une tromperie, et un risque pour vos clients. L'étiquette porte une erreur ? Annulez-la et refaites-la avec la vraie date d'ouverture ou de fabrication.",
    guide: "annuler-une-etiquette",
  },
  {
    when: (a) =>
      has(a, / (?:bruler|brule) /, / (?:carton|dechet|poubelle|papier|cagette|palette) /) &&
      / (?:peu|peut|droit|autorise|interdit|permi|dehor|cour|jardin|terrain|barbecue) /.test(a) &&
      !/ (?:ca|feu|cuisine|reserve|aide|vite|four|cuisson) /.test(a),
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
  {
    when: (a) =>
      has(a, / (?:oublie|pa fait|pas fait|manque) /, / (?:dpae|declaration d embauche|declarer l embauche) /),
    words: [],
    gerant: true,
    text: "Cela se répare : envoyez-la maintenant, avant qu'il reprenne le travail. Sans elle, un contrôle peut parler de travail dissimulé. Gardez l'accusé de réception, et prévenez votre comptable si des heures ont déjà été faites.",
    guide: "envoyer-la-dpae",
  },
  {
    when: (a) =>
      has(a, / (?:contrat|cdd) /, / (?:pa|pas|jamai) (?:encore )?signe /) &&
      / (?:grave|cdd|extra|salarie|salariee|employe|employee|serveur|serveuse|cuisinier|apprenti|plongeur) /.test(a) &&
      !/ (?:client|fournisseur|bail|rappel|location|photocopieur|prestataire|assurance|entretien|maintenance|credit) /.test(
        a,
      ),
    words: [],
    gerant: true,
    text: "Un CDD, un extra ou un temps partiel ? Remettez-le vite : la loi donne 2 jours ouvrables après l'embauche pour un CDD. Un CDD jamais signé peut devenir un CDI. Un CDI à temps plein vaut même sans papier, mais faites-le signer cette semaine.",
    guide: "relancer-une-signature",
  },
  {
    when: (a) => has(a, / registre (?:unique )?du personnel /, / (?:grave|pa de|pas de|san|obligatoire) /),
    words: [],
    gerant: true,
    text: "Il est obligatoire dès le premier salarié, et c'est souvent la première chose demandée lors d'un contrôle. ALTAIR le remplit avec vos salariés : téléchargez-le, vérifiez les dates et gardez-le sur place.",
    guide: "telecharger-le-registre-du-personnel",
  },
  {
    when: (a) =>
      has(
        a,
        / formation (?:a l |en )?hygiene /,
        / (?:personne|pa|pas|aucun|san) /,
        / (?:grave|a la|n a|obligatoire|san) /,
      ) && !/ qui /.test(a),
    words: [],
    gerant: true,
    text: "Au moins une personne de l'équipe doit l'avoir suivie. Inscrivez-vous, ou inscrivez quelqu'un, auprès d'un organisme déclaré : c'est en général deux jours. Gardez l'inscription, elle montre votre bonne foi en cas de contrôle.",
    guide: "suivre-la-formation-hygiene",
  },
  {
    when: (a) => has(a, / permi d exploitation /, / (?:grave|pa|pas|san|expire|perime|perdu) /),
    words: [],
    gerant: true,
    text: "Il est obligatoire pour servir de l'alcool, et vaut dix ans. Inscrivez-vous vite à la formation, et ne servez pas d'alcool en attendant. Sans alcool à la carte, vous n'en avez pas besoin.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    when: (a) => has(a, / visite medicale /, / (?:grave|pa|pas|oublie|jamai) /),
    words: [],
    gerant: true,
    text: "Prenez rendez-vous aujourd'hui avec votre service de santé au travail et gardez l'e-mail. La première visite se fait dans les 3 mois après l'embauche, et avant de commencer pour un mineur ou un travail de nuit.",
    guide: "suivre-les-visites-medicales",
  },
  {
    when: (a) => has(a, / perdu /, / facture /) && !/ (?:altair|client) /.test(a),
    words: [],
    gerant: true,
    text: "Demandez un double au fournisseur : il doit pouvoir le refaire. Sans facture, vous ne pouvez pas récupérer la TVA. Les factures se gardent dix ans.",
    guide: "retrouver-une-facture",
  },
  {
    when: (a) =>
      has(a, / tva /, / (?:retard|oublie|en retard|pa paye|pas paye|pa declaree|pas declaree) /) &&
      !/ (?:facture|devi|ticket|produit|plat|carte) /.test(a),
    words: [],
    gerant: true,
    text: "Déposez la déclaration tout de suite, même sans pouvoir payer : ne rien envoyer coûte plus cher. Demandez ensuite un délai de paiement depuis votre espace sur impots.gouv.fr, et prévenez votre comptable aujourd'hui.",
  },
  {
    when: (a) =>
      has(a, / (?:negatif|decouvert|dan le rouge|en rouge) /, / (?:banque|compte|decouvert|tresorerie) /) &&
      !/ (?:altair|affiche|chiffre|pourquoi|refuse) /.test(a),
    words: [],
    gerant: true,
    text: "Appelez votre banque avant qu'un paiement soit refusé, et demandez un découvert écrit. Regardez ce qui sort cette semaine, reportez ce qui peut attendre, sans toucher aux salaires. Cela dure ? Voyez vite votre comptable.",
    guide: "suivre-la-tresorerie",
  },
  {
    when: (a) =>
      has(a, / (?:ouvrir|ouvre|travailler|san|pa d|pas d) /, / (?:san|pa d|pas d) assurance /) &&
      !/ (?:salarie|mutuelle|maladie|chomage) /.test(a),
    words: [],
    gerant: true,
    text: "N'ouvrez pas sans assurance : un incendie ou un client blessé serait à votre charge, et votre bail l'exige sûrement. Appelez un assureur aujourd'hui : responsabilité civile, locaux, perte d'activité. Gardez l'attestation, le propriétaire la demande chaque année.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    when: (a) => has(a, / (?:imposer|obliger|exiger) /, / (?:tenue|uniforme|tablier) /),
    words: [],
    gerant: true,
    text: "Oui, si elle est utile au travail : hygiène, sécurité ou accueil des clients. Vous devez alors la fournir et payer son entretien. Écrivez la règle et dites-la à toute l'équipe, de la même façon pour tous.",
  },
  {
    when: (a) => has(a, / pourboire /, / (?:obligatoire|imposer|forcer|obliger) /),
    words: [],
    gerant: true,
    text: "Non : les prix sont « service compris », et un client donne ce qu'il veut, ou rien. Vous pouvez le proposer sur le terminal de paiement, avec un choix « sans pourboire » facile à toucher.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:publier|poster|mettre) /,
        / photo /,
        / (?:salarie|salariee|serveur|serveuse|client|cliente|equipe|cuisinier) /,
        / (?:droit|accord|autorise|peu|legal) /,
      ),
    words: [],
    gerant: true,
    text: "Seulement avec son accord écrit, qui dit où la photo sera montrée. Pour un enfant, il faut celui des deux parents. La personne change d'avis ? Retirez la photo. Visage flou ou de dos, sans qu'on la reconnaisse : pas besoin.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:garder|conserver) /,
        / (?:fichier client|donnee client|donnee de client|adresse de client|numero de client) /,
      ),
    words: [],
    gerant: true,
    text: "Oui, pour les réservations et les messages qu'ils ont acceptés. Supprimez ceux que vous n'avez pas vus depuis trois ans, c'est la durée conseillée par la CNIL. Un client demande d'effacer ses données ? Faites-le dans le mois.",
    guide: "effacer-les-donnees-dun-client",
  },
  {
    when: (a) => has(a, / (?:repondre|insulter|repond) /, / avi /, / (?:mechamment|insulter|sechement) /),
    words: [],
    gerant: true,
    text: "Évitez : votre réponse est lue par tous les futurs clients, et une insulte peut vous valoir une plainte. Attendez une heure, remerciez, dites ce qui s'est passé en deux phrases et proposez d'en parler au téléphone.",
    guide: "repondre-a-un-avis",
  },
  {
    when: (a) => has(a, / (?:mauvaise|basse) note /, / (?:google|avi) /, / grave /),
    words: [],
    gerant: true,
    text: "Une seule, non. Répondez-y calmement dans les jours qui suivent, puis demandez un avis à vos clients contents : la moyenne remonte vite. Trois avis disent la même chose ? C'est un vrai sujet à régler avec l'équipe.",
    guide: "repondre-a-un-avis",
  },
];
