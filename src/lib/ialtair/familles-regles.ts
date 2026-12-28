/**
 * Tournures ramenées une à une à une question connue. L'ordre compte : chaque règle lit le texte laissé par la précédente.
 */
import { MOIS } from "./quotidien/mots";

type Regle = (texte: string) => string;
type Reecriture = string | ((...morceaux: string[]) => string);
const regle =
  (motif: RegExp, vers: Reecriture): Regle =>
  (texte) =>
    texte.replace(motif, vers as string);

/** Ce que l'on vend, ce que l'on dépense, les fermetures. */
const VENTES_ET_CHARGES: readonly Regle[] = [
  // « Si je sers 8 formules de plus », « 8 cafés de plus par jour, ça rapporte combien ? »
  regle(
    /^((?:et )?si (?:je |on |nous )?)(?:sers|sert|servais|servait|servions|sors|sort|fais|ajoute|passe a) (?=\d+ [a-z]{3,})/,
    "$1vends ",
  ),
  regle(
    /^(?:combien (?:me |ca |nous )?(?:rapporte\w*|fer(?:ait|aient)|fait|font) )?(\d+ (?!euros?|couverts?|clients?|personnes?|heures?|jours?|pour|tickets?|points?)[a-z]{3,}(?: [a-z]+){0,2} (?:de|en) (?:plus|moins)(?: (?:par|chaque) (?:jour|semaine|mois))?)(?: (?:ca |cela )?(?:me |nous )?(?:rapporte\w*|fait|ferait|donne) (?:combien|quoi))?$/,
    "si je vends $1",
  ),
  // « Si j'ajoute 5 cocktails par soir »
  regle(
    /^((?:et )?si (?:je |j |on |nous )?)(?:ajout\w*|rajout\w*|vends? encore) (\d+ [a-z]{3,}(?: [a-z]+){0,2}?)(?: (?:de|en) plus)? (?:par|chaque) (jour|soir|midi|service|semaine|mois)$/,
    (_, d: string, x: string, p: string) =>
      `${d.replace(/(?<= )j $/, "je ")}vends ${x} de plus par ${/semaine|mois/.test(p) ? p : "jour"}`,
  ),
  // « Je veux m'acheter un piano à 12 000 € » : ce qu'il resterait en banque.
  regle(
    /^(?:est ce que )?(?:je |on |nous )(?:veux|veut|voudrais|voudrait|aimerais|pense|compte) (?:m |nous )?(?:acheter|investir|depenser|changer|payer) ((?:\w+ ){0,6}\d{3,7})(?: ?(?:€|euros?))?(?: .*)?$/,
    "est ce que je peux acheter $1 euros",
  ),
  // « Est-ce qu'on ouvre le 1er janvier ? », « quels jours on ferme en janvier ? »
  regle(
    /^(?:est ce que |est ce qu )?(?:on |je |nous )(?:ouvre|ferme|ouvrons|fermons|travaille)s? (?=(?:le \d{1,2}(?:er)?(?: [a-z]{3,})?|demain|a noel|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche)(?: prochain)?$)/,
    "prevision fermeture ",
  ),
  regle(
    /^quels? jours? (?:est ce qu )?(?:on |je |nous )(?:est |sera |serons |sommes )?(?:ferme|fermes|fermons)(?: (en \w+|cette semaine|la semaine prochaine|le mois prochain|ce mois(?: ci)?))?$/,
    (_, q?: string) => `prevision fermeture ${q ?? "des 30 prochains jours"}`,
  ),
  // « Mes achats alimentaires » : la nourriture, et non un fournisseur de ce nom.
  regle(
    /^(?:quels? (?:sont )?)?(?:mes |les |nos )?(?:achats?|depenses?|factures?) alimentaires?( (?:de|d)(?= ))?(?= |$)/,
    (_, de?: string) => `combien j ai depense en nourriture${de ? " en" : ""}`,
  ),
  // « Couverts de novembre 2025 » : ceux qui ont été servis, et non une prévision.
  regle(
    new RegExp(`^(?:les |mes |nos )?couverts (?:de |d |en |du mois de |du mois d )(?=(?:${MOIS})(?= |$))`),
    "combien de couverts en ",
  ),
  // « Quelle charge a le plus baissé ? »
  regle(
    /^(?:quelles?|la|les) (?:est la |sont les )?(charges?|depenses?|frais) (?:qui )?(?:a|ont|est|sont) (?:le )?(?:plus )?(baisse|diminue|recule|augmente|monte|grimpe|explose|derape|flambe)\w*(?= |$)/,
    (_, __, v: string) => `quelles charges ont ${/^(?:explose|derape|flambe)/.test(v) ? "augmente" : v}`,
  ),
  regle(
    /^(?:mes |les )?(?:charges?|depenses?|frais) (?:qui (?:montent|augmentent)|en hausse)(?= |$)/,
    "quelles charges ont augmente",
  ),
  regle(
    /^(?:mes |les )?(?:charges?|depenses?|frais) (?:qui (?:baissent|diminuent)|en baisse)(?= |$)/,
    "quelles charges ont baisse",
  ),
  // « Quelles pannes sont ouvertes ? », « il y a des pannes ? »
  regle(
    /^(?:est ce qu |est ce que )?(?:quelles?|combien de|il y a (?:des|une)|y a t il (?:des|une)|j ai (?:des|une)) pannes?(?: (?:sont|est|reste\w*|encore|toujours|ouvertes?|en cours|non reparees?|actuellement|en ce moment))*$/,
    "materiel en panne",
  ),
  // « Quel plat me rapporte le plus d'argent ? » : la marge des plats, et non l'argent en banque.
  regle(
    /^(?:quels? (?:est le |sont les )?|le |les )plats? (?:qui )?(?:me |nous )?rapporte(?:nt)? le plus(?: d argent)?$/,
    "quel plat rapporte le plus",
  ),
  // « Les ventes de décembre par semaine »
  regle(
    new RegExp(`^(?:les |mes |nos )?(?:ventes?|ca|chiffre d affaires) (?:de |d |en )(${MOIS}) par semaine$`),
    "ventes par semaine en $1",
  ),
];

/** Les mots du métier : réparations, trésorerie, prix, dates de fête. */
const MOTS_DU_METIER: readonly Regle[] = [
  regle(
    /^(?:a partir de|a) quelle heure (?:est ce que )?(?:je suis|on est|je deviens|on devient) rentable(?: (?:le|la|dans la) (?:jour|journee))?$/,
    "seuil de rentabilite par jour",
  ),
  // « Coût des réparations » : la charge d'entretien, et non le coût des marchandises.
  regle(
    /^(?:le |mon |mes |quel est le )?(?:cout|depenses?|montant|budget) (?:des |de |de la |d |en )?(?:mes |nos )?(?:reparations?|depannages?)(?= |$)|^combien (?:j ai |on a )?(?:depense|paye|mis) (?:en|pour|dans) (?:les |des |mes )?(?:reparations?|depannages?)(?= |$)/,
    "combien m ont coute les reparations",
  ),
  // « On a fermé trois jours en août, on a perdu combien ? » : la même estimation, pour une fermeture passée.
  regle(
    /^(?:on a|j ai|nous avons) ferme (.*(?:jours?|semaines?|mois)(?: .+)?) (?:on a|j ai|nous avons|ca (?:m |nous )?a) (?:perdu|coute) combien$/,
    "si je ferme $1 je perds combien",
  ),
  // « Le midi en semaine, ça tourne comment ? » : les ventes de chaque midi, et non le compte rendu.
  regle(
    /^(?:et )?(?:le |les |ce )?(midi|soir)s? (?:en semaine |de (?:la )?semaine )(?:ca )?(?:tourne|marche|donne|se passe|fait)(?:nt)? (?:comment|combien|quoi|bien)$|^comment (?:ca )?(?:tourne|marche|se passe) (?:le |les )?(midi|soir)s? (?:en|de la|la) semaine$/,
    (_, a?: string, b?: string) => `quel ${a ?? b} marche le mieux`,
  ),
  // « J'ai combien de sous de côté ? » : le solde en banque.
  regle(
    /^(?:j ai |on a |il (?:me |nous )?reste |il y a )?combien (?:de sous|de tresorerie|de cash|d argent)(?: (?:j ai|on a|il (?:me |nous )?reste))?(?: (?:de cote|en reserve|d avance|devant (?:moi|nous)))?$/,
    "combien j ai en banque",
  ),
  // « Le beurre a augmenté depuis quand ? » : le suivi de son prix.
  regle(
    /^(?:depuis quand )(?:le |la |les |l )([a-z]{3,}) (?:coute|a augmente|est|a pris)(?: .+)?$|^(?:le |la |les |l )([a-z]{3,}) (?:coute(?:nt)? plus cher|a augmente|ont augmente) depuis quand$/,
    (_, a?: string, b?: string) => `prix du ${a ?? b}`,
  ),
  // « Combien j'ai facturé de traiteur ? » : ce que l'on vend, et non les factures reçues.
  regle(/^combien (j ai|on a|nous avons) factures? (?=(?:de |d |en )(?!fournisseurs?|achats?))/, "combien $1 vendu "),
  // « On a fait combien à Halloween ? » : une date.
  regle(/(?<= |^)(?:a|pour|pendant|le soir d|la nuit d) halloween(?= |$)/, "le 31 octobre"),
  // « CA de la fête nationale », « ventes d'halloween » : une date, et non le nom d'un produit.
  regle(
    /(?<=^(?:mon |mes |le |les |quel (?:est|etait) le )?(?:ca|chiffre(?: d affaires)?|ventes?|recettes?|couverts) )(?:de |d |a |pour )?(?:la |l )?(fete nationale|fete du travail|fete de la musique|halloween)(?= |$)/,
    (_, nom: string) =>
      `du ${{ "fete nationale": "14 juillet", "fete du travail": "1er mai", "fete de la musique": "21 juin", halloween: "31 octobre" }[nom]}`,
  ),
  // « Prévois-moi le chiffre du 31 » : une prévision, donc le 31 à venir et non le dernier passé.
  regle(
    /^(?:prevois|prevoyez|anticipe|estime)(?: moi| nous)? (?:le |les |mon |mes |la |ma )?(?:chiffre(?: d affaires)?|ca|ventes|recettes?) (?!d hier|du mois dernier|de la semaine derniere)/,
    "prevision du ca ",
  ),
  // « Mon plat qui me coûte le plus cher à faire » : une recette, et non un salaire.
  regle(
    /^(?:c est quoi |quel est |quels sont )?(?:le |mon |les |mes )?(plats?|recettes?|desserts?|entrees?) (?:qui )?(?:me |nous )?coute(?:nt)? le plus(?: cher)?(?: a (?:faire|produire|preparer))?$/,
    "mon $1 le plus cher a faire",
  ),
  // « Quand commence Camille ? » : la date de son contrat.
  regle(
    /^quand (?:est ce que )?(?:commence|demarre|debute) (?!le |la |les |l |mon |ma |mes |un |une )([a-z]{3,})$/,
    "quand $1 a commence",
  ),
];

/** Repères, équipe, couverts à prévoir. */
const EQUIPE_ET_REPERES: readonly Regle[] = [
  // « Ça sert à quoi le prime cost ? » : ce que le mot veut dire, et non son montant.
  regle(/^(?:(?:et )?(?:ca|il|elle) )?(?:sert|servent) a quoi (?:le |la |les |l |un |une )?(.+)$/, "c est quoi $1"),
  // « Je suis dans les clous sur le personnel ? » : ce coût face au repère.
  regle(
    /^(?:est ce que )?(?:je suis|on est|suis je|sommes nous) (?:dans les (?:clous|normes?)|bon|bien|au bon niveau) (?:sur|pour|cote) (?:le |la |les |mon |ma |mes )?(personnel|salaires|masse salariale|equipe|loyer|matieres?|marchandises|food cost|energie)$/,
    "part de $1 dans le ca",
  ),
  // « Pourquoi le bénéfice est si bas ? » : où part l'argent, et non la liste des anomalies.
  regle(
    /^pourquoi (?:le |mon |ma |la |notre |est ce que je fais (?:si |aussi )peu de )?(?:benefices?|resultat|marge|rentabilite) (?:est |sont )?(?:si |aussi |trop |tres )?(?:bas|basse|faible|petite?|mauvaise?|nulle?)$/,
    "comment ameliorer ma rentabilite",
  ),
  regle(
    /^(?:fais |faire |fais moi )?(?:le |un )?(?:point|bilan|resume) (?:sur |de |des )(?:mes |les |nos )?fournisseurs$/,
    "combien ai je achete ce mois ci et chez qui",
  ),
  // « Qui remplace Camille si elle est malade ? » : la même recherche que « qui peut remplacer Camille ? ».
  regle(
    /^qui (?:remplace|remplacerait|remplacera) (?!le |la |les |un |une )([a-z]{3,}) (?:si|quand) .+$/,
    "qui peut remplacer $1",
  ),
  // « Je n'arrive pas à me connecter à ma caisse » : la liaison de la caisse, et non le mot de passe.
  regle(
    /^(?:je n arrive (?:pas|plus) a |impossible de |on n arrive (?:pas|plus) a )(?:me |se )?(?:connecter|relier|brancher) (?:a |avec )?(?:ma |la |notre )caisse$/,
    "ma caisse est bien reliee",
  ),
  regle(
    /^quand (?:a eu lieu|a ete|etait|est arrivee?|date) (?:la |ma )?derniere livraison(?= |$)/,
    "derniere livraison",
  ),
  // « Combien de couverts je dois prévoir le 31 ? » : ceux à venir, et non ceux du mois passé.
  regle(
    /^(?:(?:je|on) (?:dois|doit) prevoir )?combien de (?:couverts|clients) (?:est ce que )?(?:(?:je|on) (?:dois|doit|peux|peut) |dois je |faut il |il faut )?(?:prevoir|attendre) /,
    "combien de couverts prevus ",
  ),
  regle(
    /^(?:je|on) (?:dois|doit) (?:prevoir|attendre) combien de (?:couverts|clients) /,
    "combien de couverts prevus ",
  ),
  regle(
    /^(?:la |une )?(?:prevision|estimation) (?:du nombre )?de (?:couverts|clients) /,
    "combien de couverts prevus ",
  ),
  // « Combien de jours de vacances reste-t-il à Marie ? » : ses congés.
  regle(
    /^(combien (?:de jours )?de|solde de) vacances (?=(?:est ce qu il |il )?(?:me |lui )?(?:reste|restants?)(?= |$))/,
    "$1 conges ",
  ),
  // « Combien de repas offerts ? » : ce que la caisse a compté en offerts, et non tous les couverts.
  regle(
    /^combien (?:de |d )(?:repas|plats?|cafes?|boissons?|desserts?|verres?|articles?|produits?|tables?) offerts?(?= |$)/,
    "remises et offerts",
  ),
];

/** Tournures relevées aux tours 44 et 45, puis l'emploi et les fermetures. */
const DEMANDES_COURANTES: readonly Regle[] = [
  // Tour 44 : l'électricité n'est pas un fournisseur, « 200 000 € ce mois-ci » compte ce qui est déjà fait.
  regle(
    /^(?:est ce que |est ce qu )?(?:je |on )(?:depense|consomme|paie|paye) trop (?:en |d |de |pour (?:le |la |l )?)(electricite|energie|gaz|loyer|assurances?|abonnements?|publicite)(?= |$)/,
    "charges de $1",
  ),
  regle(
    /^(?:(?:quelle|quelles) (?:est |sont )?(?:la |les )?)?differences? entre (?:mes|les|nos) (?:deux |2 |trois )?(?:restaurants?|etablissements?|sites|adresses)$/,
    "quel restaurant vend le plus",
  ),
  regle(
    /^((?:mes |les |nos )?ventes baissent|(?:mon |le )?(?:ca|chiffre) baisse) (?:je fais quoi|que faire|quoi faire|on fait quoi|comment faire|qu est ce que je fais)$/,
    "pourquoi $1",
  ),
  regle(
    /^(?:dans )?combien de (?:temps|jours) (?:il (?:me )?faut )?(?:pour|avant de?|avant d) (?:atteindre|arriver a|faire) (\d[\d ]*)(?: ?(?:€|euros?))? (?=(?:ce|cette) (?:mois|semaine|annee))/,
    "il me manque combien pour faire $1 euros ",
  ),
  regle(
    /^(?:il (?:me |nous )?(?:faut|faudrait)|(?:j ai|on a) besoin de|(?:je|on) (?:dois|doit) (?:mettre|prevoir)) combien de (?:serveu\w+|cuisini\w+|plongeu\w+) (?=(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|demain|ce |cette |la semaine|le |pour )/,
    "il me faut combien de monde ",
  ),
  regle(
    /^(?:ma |la |le |mon )?(?:prochaine? )?(?:commission|visite|inspection) (?:d |de l )?hygiene (?:c est |est |passe )?quand$|^quand (?:a lieu|est|passe) (?:le |la |mon |ma )?(?:prochaine? )?(?:controle|commission|visite|inspection) (?:d |de l )?hygiene$/,
    "controle hygiene quand",
  ),
  // Tour 45 : « couteau » n'est pas un coût, « commande … en retard » n'est pas un ordre.
  regle(
    /^(?:la |ma |mes |les |une )?commandes? (?:de |d |du |chez )?(?:\w+ ){1,3}(?:est |sont |toujours |encore )*en retard$/,
    "quelles commandes sont en retard",
  ),
  regle(
    /^ou en (?:est|sont) (?:ma |la |mes |les )?(?:commandes?|livraisons?)(?: (?:de|du|d|des|chez) .+)?$/,
    "quelles livraisons sont attendues",
  ),
  regle(
    /^(?:est ce que )?(?:le |la |l |mon |ma )?(gaz|electricite|energie|loyer|assurance) (?:a|est|ont) (?:encore |beaucoup )?(?:augmente|monte|baisse)$/,
    "charges de $1",
  ),
  regle(
    /^(?:est ce que |est ce qu )?(?:je suis|on est|nous sommes) (?:plus |trop |moins )?chere?s? (?:que|qu|par rapport a) (?:mes |les |mon |le |la )?(?:voisins?|concurren\w*|autres?(?: restaurants?| restos?)?|quartier)$/,
    "prix de mes concurrents",
  ),
  regle(
    /^qui (?:a |est ce qui a )?(?:fait )?(?:le )?(plus|moins) (?:travaille|bosse)(?= |$)/,
    "qui a fait le $1 d heures",
  ),
  regle(/^qui a (?:travaille|bosse) le (plus|moins)(?= |$)/, "qui a fait le $1 d heures"),
  regle(
    /^combien de (?:jours de )?(?:vacances|conges)(?: payes)? (?:pour|a) (?:un |une )(?:nouveau |nouvelle )?(?:salariee?|serveu\w*|cuisini\w*|employee?|embauchee?)$/,
    "combien de jours de conges par an",
  ),
  // « Badger » est le mot de beaucoup de restaurants pour « pointer ».
  regle(/(?<= |^)badg(e|er|es|ent)(?= |$)(?<!(?:mon|ma|mes|le|la|les|un|son|ses|des|de) badges?)/g, "point$1"),
  // « Quel frigo est en retard de relevé ? » : les contrôles à faire, et non les retards de l'équipe.
  regle(
    /^(?=.*(?<= |^)(?:frigos?|congelateurs?|releves?|temperatures?)(?= |$))(?=.*(?<= )en retard(?= |$))(?!.*(?<= |^)(?:salarie\w*|equipe|serveu\w*|livraison|facture)(?= |$)).*$/,
    "quels controles haccp restent a faire",
  ),
  // « Un cuisinier au smic me coûte combien ? »
  regle(
    /^(?:un |une )(\w+)(?: \w+)? (?:au|paye au|payee au) smic (?:ca )?(?:me |nous |m )?(?:coute\w*|revient a) combien(?: par mois| en tout)?$/,
    "combien coute un $1 au smic",
  ),
  regle(
    /^combien (?:me |ca |ca me )?coute(?:rait|ra)? (?:un |une )(?:cuisinier\w*|commis|plongeu\w*|barman|barmaid|runner|manager)$/,
    "combien coute un serveur par mois",
  ),
  // « Le café gourmand marche ? »
  regle(
    /^((?:est ce que |est ce qu )?(?:le |la |les |l |mon |ma |mes )[a-z]{4,}(?: [a-z]{4,}){0,2} (?:marche|marchent|se vend|se vendent))$/,
    "$1 bien",
  ),
  // « On est fermés quand ? », « le café est ouvert le 31 ? » : les fermetures notées.
  regle(
    /^(?:on est|nous sommes|je suis|sommes nous) fermee?s? quand$|^quand (?:est ce qu )?(?:on est|nous sommes|je suis|sommes nous|est on) fermee?s?$|^(?:mes |les |nos )?(?:prochaines? )?fermetures?(?: prevues?| notees?)?$/,
    "prevision fermeture des 30 prochains jours",
  ),
];

const REGLES: readonly Regle[] = [...VENTES_ET_CHARGES, ...MOTS_DU_METIER, ...EQUIPE_ET_REPERES, ...DEMANDES_COURANTES];

export const relireTournures = (texte: string): string => REGLES.reduce((dit, regle) => regle(dit), texte);
