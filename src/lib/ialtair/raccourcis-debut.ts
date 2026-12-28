/** Phrases réécrites avant lecture, première partie. L'ordre des règles compte : chacune lit ce que la précédente a écrit. */
import { MOTS_DE_PERIODE } from "./periode";

/** « Si je réduis mes achats de 10 % », « combien j'ai jeté », « donne-moi trois idées » : les questions parlées. */
export const raccourcisOraux = (texte: string): string =>
  texte
    // « Si je réduis mes achats de 10 % je gagne combien » : la même question que « si mes achats baissent de 10 % ».
    .replace(
      /^(?:(?:mon |le )?(?:benefice|resultat|gain) |(?:combien )?(?:j |je |on )?(?:economis\w*|gagn\w*)(?: combien)? )?si (?:je |on |nous )(baiss\w*|redui\w*|diminu\w*|coup\w*|augment\w*) (?:(?:de )?(\d{1,2}(?:,\d+)? ?%) )?((?:les |la |le |l |mes |ma |mon |des |du |de la |d |de mes )?(?:masse salariale|charges?|depenses?|frais|achats?|marchandises?|personnel|salaires?|loyer|energie|electricite|gaz|nourriture))(?: (?:de )?(\d{1,2}(?:,\d+)? ?%))?( .*)?$/,
      (tout, verbe: string, avant: string | undefined, quoi: string, apres: string | undefined, fin = "") => {
        const pct = avant ?? apres;
        return pct
          ? `si ${quoi
              .replace(/(?:de )?(?:la|ma) masse salariale/, "le personnel")
              .replace(/^(?:des|d|de mes) /, "mes ")
              .replace(/^du /, "le ")
              .replace(
                /^de la /,
                "la ",
              )} ${verbe.startsWith("augment") ? "augmente" : "baisse"} de ${pct}${/combien|gagn|economis|quoi/.test(fin) ? "" : fin}`
          : tout;
      },
    )
    // « Que se passe-t-il si je perds 15 % de clients » : la simulation des ventes en moins.
    .replace(
      /^(?:(?:que|qu est ce qui|qu est ce qu il) (?:se )?(?:passe|passerait|arrive|arriverait)(?: t il)? |(?:ca|cela) (?:fait|donne|donnerait|ferait) quoi )?si (?:je |on |nous )(per[dt]\w*|gagn\w*) (\d{1,2}(?:,\d+)? ?(?:%|pour ?cents?)) (?:de |d |des )?(?:mes |mon )?(?:clients?|clientele|couverts?|ventes?|ca|chiffre(?: d affaires)?)$/,
      (_, verbe: string, pct: string) => `si je vends ${pct} de ${verbe.startsWith("per") ? "moins" : "plus"}`,
    )
    // « Combien de temps pour amortir un four à 8 000 € » : les ventes qu'il faut pour le payer.
    .replace(
      /^(?:en |dans )?combien (?:de temps|de mois|d annees)(?: (?:faut il|il faut|me faut il))? pour (?:amortir|rentabiliser) (?!.*(?:prets?|emprunts?|credit))(?=.*\d{3})/,
      "combien de ca pour amortir ",
    )
    // « Combien j'ai jeté cette semaine » : les pertes notées, et non les achats.
    .replace(
      /^(?:combien |qu est ce que |ce que )?(?:j ai|on a|a t on|ai je|nous avons) (?:jete|gaspille|perdu en stock)(?! combien)(?= |$)/,
      "pertes",
    )
    // « Combien on fait par serveur » : la limite est dite, au lieu des ventes par service.
    .replace(
      /^combien (?:on |je |nous )?(?:fait|fais|faisons|vend|vends)(?: on)? par (?:serveuse|serveur|employe|salarie|personne en salle)$/,
      "ventes par serveur",
    )
    // « La TVA de chaque trimestre », « le CA de chaque mois » : la même question que « par trimestre » (C19-477, C19-483).
    .replace(
      /(?<= |^)(ca|chiffre d affaires|ventes?|marges?(?: brutes?)?|benefices?|resultats?|tva|couverts|tickets? moyens?|charges|depenses|achats|masse salariale) (?:de |pour |a )?chaque (jour|semaine|mois|trimestre|semestre)(?= |$)/,
      "$1 par $2",
    )
    // « Le CA de chaque restaurant » : un chiffre par adresse, et non un article nommé « chaque restaurant » (C19-482).
    .replace(
      /(?<= |^)(ca|chiffre d affaires|ventes?|marges?(?: brutes?)?|benefices?|resultats?|tva|couverts|tickets? moyens?|charges|depenses|achats|masse salariale|cout matiere) (?:de |pour |dans |a )?(?:chaque|chacun de (?:mes|nos)|chacun des|chacune de (?:mes|nos)|chacune des) (?:restaurant|etablissement|adresse|site)s?(?= |$)/,
      "$1 par restaurant",
    )
    // « Le café vend combien par mois », l'adresse déjà lue ; « combien se vend le café », le produit.
    .replace(/^(?:(?:le|la|l) )?(?:vend|fait) combien par (mois|semaine|jour)$/, "ca moyen par $1")
    .replace(/^combien (?:vend|fait) par (mois|semaine|jour)$/, "ca moyen par $1")
    .replace(/^(?:a )?combien se vend(?:ent)? (?:le |la |les |l |mon |ma |mes )?(?=\w)/, "ventes de ")
    // « Je dois payer double ? » : la règle des jours fériés, et non les factures.
    .replace(
      /^(?:et )?(?:est ce que |est ce qu )?(?:je dois |on doit |il faut |dois je |faut il )(?:les |le )?payer (?:en )?double$/,
      "majoration jour ferie",
    )
    // « Est-ce que tout le monde est venu ? » : les pointages qui manquent.
    .replace(
      /^(?:est ce que |est ce qu )?tout le monde (?:est|etait) (?:bien )?(?:venu|la|present|arrive)(?= |$)/,
      "qui n a pas pointe",
    )
    // « Donne-moi trois idées pour gagner plus » : les pistes de rentabilité.
    .replace(
      /^(?:donne moi |as tu |tu as |j aimerais )?(?:une?|des|deux|trois|quatre|cinq|\d{1,2}|quelques) (?:idees?|conseils?|pistes?|astuces?) pour (?:gagner|etre|(?:ameliorer|augmenter)(?! (?:mon |mes |le |les |nos )?(?:chiffre|ca|ventes)(?= |$))).*$/,
      "comment etre plus rentable",
    );

/** Mois et jours écrits à demi, températures anormales, produit qui « marche bien ». */
export const raccourcisDatesEtReleves = (texte: string): string =>
  texte
    // « CA du mois de décembre », en décembre : les ventes faites, comme « CA de décembre », et non la prévision.
    .replace(
      /^((?:(?:quel est |c est quoi )?(?:le |mon |notre )?)(?:ca|chiffre(?: d affaires)?)|(?:mes |les )?ventes) (?:du |le |pour le |au |sur le )?mois (?:de |d )(?=(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$))/,
      "$1 de ",
    )
    // « Jeudi 17 au soir », « ca de samedi 12 » : le jour du mois, et non le mois entier (CA15-34).
    .replace(
      /(?<= |^)(?:(?:du |de |le )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)) (\d{1,2})(?= (?:au |le )?(?:soir|midi|matin)(?= |$)| par (?:rapport|restaurant)|$)/,
      "du $1",
    )
    // « Quel jour de la semaine je vends le plus de vin » : les jours comparés, et non cette semaine (CA15-29).
    .replace(
      /^(quels? jours?) de la semaine (?=(?:est ce que |est ce qu )?(?:je |on |nous )(?:vends?|vendons) (?:le )?(?:plus|moins) (?:de |d ))/,
      "$1 ",
    )
    // « Une température anormale cette semaine », « le frigo a eu un problème » : les relevés (CA15-28).
    .replace(
      /^(?:est ce qu |est ce que )?(?:il y a eu|il y a|y a t il eu|y a t il|y a eu|j ai eu|on a eu|des|une|un|quelles?|y a|avons nous eu) (?:une |des |un |les )?(?:temperatures?|releves?) (?:anormales?|anormaux|hors limites?|trop (?:hautes?|elevees?|basses?)|mauvaises?)(?= |$)/,
      "temperatures relevees",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:le |la |les |un |une |mon |mes )?(frigos?|congelateurs?|chambres? froides?)((?: (?:de|du|d) (?:la |l )?\w+){0,2}) (?:a|ont|avait|avaient) (?:eu )?(?:un |des |une )?(?:problemes?|soucis?|pannes?|alertes?)(?= |$)/,
      "temperature $1$2 des 7 derniers jours",
    )
    // « Le tiramisu marche bien ? » : ses ventes.
    .replace(
      /^(?:est ce que |est ce qu )?(?:le |la |les |l |mon |ma |mes )(?!(?:restaurants?|restos?|brasseries?|bistrots?|affaires?|terrasse|midi|soir|matin|semaine|mois|annee|site|page|application|connexion|caisse|sonde|frigos?|promotions?|offres?|equipe|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week|livraison|emporter|service|carte|menu|publicite|pub)(?= |$))([a-z]{4,}(?: [a-z]{4,})?) (?:marche|marchent|se vend|se vendent|part|partent) (?:bien|mal|encore)$/,
      "ventes de $1",
    );

/** Coût d'un client ou d'une heure, loyer, météo, fermeture, embauche et seuil. */
export const raccourcisCoutsEtEquipe = (texte: string): string =>
  texte
    // « Combien coûte un client » : son coût, et non le ticket moyen.
    .replace(/^combien (?:me |ca |nous )?(?:coute|revient) (?:un |chaque )client(?= |$)/, "combien me coute un couvert")
    .replace(
      /^combien (?:me |ca |nous )?coute une heure (?:de |en |d )(?:cuisine|salle|service|serveur|cuisinier|travail|equipe)$/,
      "cout d une heure de travail",
    )
    // « Le temps joue sur mes ventes ? » : la pluie et le chiffre d'affaires.
    .replace(
      /^(?:est ce que )?(?:le temps|la meteo|la pluie|le mauvais temps) (?:joue|influence|change|impacte|a un impact|a un effet)(?: beaucoup| vraiment)? (?:sur )?(?:mes |les |mon |le )?(?:ventes?|ca|chiffre(?: d affaires)?|clients?|frequentation)$/,
      "est ce que la pluie fait baisser mon chiffre",
    )
    // « Mon loyer est-il trop cher ? » : sa part des ventes.
    .replace(
      /^(?:est ce que )?(?:mon |le |notre )?loyer (?:est|c est)(?: il)? (?:trop )?(?:cher|eleve|lourd|haut|normal|correct)$/,
      "le loyer represente combien",
    )
    // « Combien de serveurs samedi soir » : la salle, et non toute l'équipe (CA15-37).
    .replace(
      /^combien (?:de |d )(serveu(?:rs?|ses?)|cuisiniers?) (?:(?:travaillent|travaillaient|il y a|j ai|on a|sont prevus|sont la) )?(?=(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|hier|aujourd hui|ce soir|ce midi)(?= |$))/,
      (_, m: string) => `qui travaille en ${m.startsWith("s") ? "salle" : "cuisine"} `,
    )
    // « Fermé le 31 décembre ? », « on est ouvert le 1er janvier ? » : les fermetures notées, que la prévision connaît.
    .replace(
      /^(?:est ce que |est ce qu )?(?:(?:on |je |nous |(?:le |la |mon |ma )(?:restaurant|resto|cafe|brasserie|bistrot|bar) )?(?:est |suis |sera |serai |sommes )?(?:ouverts?|fermes?)|(?:suis je|est on|sommes nous) (?:ouverts?|fermes?)) (?=(?:le \d{1,2}(?:er)?(?: [a-z]{3,})?|demain|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?)$)/,
      "prevision fermeture ",
    )
    // « Prépare-moi le mois de janvier » : ce qui est prévu, et non le mois de janvier passé.
    .replace(
      /^(?:prepare|anticipe|preparer|anticiper)(?: moi| nous)? (?=(?:le mois |la semaine |les vacances |janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))(?!.*(?:planning|commandes?|dossier|paies?|compta\w*))/,
      "prevision du ca de ",
    )
    // « Si j'embauche un serveur à 2 500 € » : ce qu'il faut vendre en plus pour le payer.
    .replace(
      /^(?:et )?(?:si )?(?:j |je |on |nous )?(?:embauche\w*|recrute\w*|prends?) (?:quelqu un|(?:une? |\d )?(?:serveu\w*|cuisinier\w*|commis|plongeur|barman|runner|manager|apprenti\w*|extra|salariee?|employee?|personne)) (?:\w+ ){0,3}?a (\d{3,5})(?: ?(?:€|euros?))?(?: net| brut)?(?: par mois)?(?: (?:ca (?:donne|fait|change) quoi|ca (?:me |nous )?coute combien|combien (?:il faut|je dois) .*))?$/,
      "combien de ventes pour payer un salarie a $1 euros",
    )
    // « À quelle date mon seuil est atteint » : le seuil, et non l'objectif de vente.
    .replace(
      /^(?:quand|quel jour|a quelle date) (?:est ce que )?(?:mon |le )?seuil (?:de rentabilite )?(?:est|sera|a ete) (?:t il )?atteint/,
      "seuil de rentabilite",
    );

/** Meilleur dessert, jour rentable, heures prévues, stock à commander, factures d'un fournisseur. */
export const raccourcisProduitsEtFactures = (texte: string): string =>
  texte
    // « Quel est mon meilleur dessert » : les desserts les plus vendus, et non le meilleur service (CA15-26).
    .replace(
      /^(?:quel(?:le)?s? (?:est |sont |a ete |etait )?)?(?:mon |ma |mes |le |la |les |notre |nos )?(meilleur|pire)e?s? (desserts?|entrees?|vins?|boissons?|bieres?|cocktails?|cafes?|pizzas?|burgers?|viandes?|poissons?|fromages?|menus?|formules?)(?= |$)/,
      (_, m: string, f: string) => `${f} ${m === "pire" ? "le moins vendu" : "le plus vendu"}`,
    )
    // « Quel est mon jour le plus rentable » : le résultat de chaque jour, et non ses ventes.
    .replace(
      /^(?:quel (?:est )?(?:mon |le )?jour(?: de la semaine)? (?:est )?(?:le |la )?|(?:le |mon )?jour (?:de la semaine )?(?:est )?le )(plus|moins) rentable(?= |$)/,
      "quel jour je gagne le $1 d argent",
    )
    // « Il me reste combien si je paie tout » : la banque une fois les sorties prévues payées.
    .replace(
      /^(?:combien il me reste(?:ra|rait)?|il me reste(?:ra|rait)? combien) si je paie tout(?: le monde)?$/,
      "combien il me restera en banque",
    )
    // « Combien de salariés embauchés cette année » : les arrivées.
    .replace(/(?<= |^)(?:salaries?|employes?|personnes?) (?=(?:embauchee?s|recrutee?s)(?= |$))/, "")
    // « Heures prévues samedi » : celles du planning, et non le coût du personnel.
    .replace(
      /^(?:combien d |les |nombre d )?heures? (?:prevues?|planifiees?)(?: au planning)? (?=\w)/,
      "combien d heures au planning ",
    )
    .replace(/^(combien d heures au planning (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))$/, "$1 prochain")
    // « Combien de tomates commander » : ce qu'il en reste, avec son minimum.
    .replace(
      /^(?:combien|quelle quantite) (?:de |d )([a-z]{4,}(?: [a-z]{4,})?) (?:je dois |il faut |faut il |dois je |a )?(?:commander|racheter|recommander)$/,
      "il me reste combien de $1",
    )
    .replace(
      /^((?:le |la |les |mon |mes )?(?:ca|ventes?|chiffres?(?: d affaires)?)) (?=(?:pizzas?|desserts?|entrees?|plats?|burgers?|cocktails?|vins?|bieres?|cuisine|menus?|salades?|pates|glaces?|softs?|sodas?|viandes?|poissons?|terrasse|salle|comptoir|bar|etage|jardin|patio|rooftop)(?= |$))/,
      "$1 des ",
    )
    // « Factures metro novembre » : celles d'un fournisseur, et non les factures à payer.
    .replace(
      /^((?:les |mes )?(?:factures?|achats)) (?!impaye|paye|fourniss|recue|valid|achat|en |a |de |du |chez |par |semaine|mois|moyen|viande|boisson|alcool|legume|poisson|nourriture)([a-z]{4,}) (?:en |de |d )?((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?)$/,
      (tout, quoi: string, qui: string, quand: string) =>
        /^(?:janvier|fevrier|mars|avril|juin|juillet|aout|septembre|octobre|novembre|decembre)$/.test(qui)
          ? tout
          : `${quoi} chez ${qui} en ${quand}`,
    )
    .replace(
      /^((?:les |mes )?(?:factures?|achats?)) (?=(?:metro|transgourmet|promocash|sysco|pomona|davigel|episaveurs|terreazur|passionfroid)(?= |$))/,
      "$1 chez ",
    );

/** Tel jour de la semaine en moyenne, un rayon d'achats, un salaire, une période face à une autre. */
export const raccourcisJoursEtRayons = (texte: string): string =>
  texte
    // « CA des lundis de novembre », « combien je fais le lundi » : ces jours-là, et non tout le mois ni le dernier lundi.
    .replace(
      /^(?:le |mon |les |mes )?(?:ca|chiffre(?: d affaires)?|ventes) (?:des|les|du|le|de tous les|tous les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s? (?=(?:de |d |en |au mois |cette annee|l an|depuis |ce mois|(?:le |du )mois|(?:le |du )trimestre|ce trimestre))(?!(?:de |d )?(?:la semaine|cette semaine|avant|apres))/,
      "ca moyen des $1s ",
    )
    .replace(
      /^(?:le |mon )?(?:ca|chiffre(?: d affaires)?|ventes) (?:des|tous les|de tous les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s$/,
      "ca moyen des $1s",
    )
    // « Ticket moyen du samedi en novembre » : ces samedis-là.
    .replace(
      /^(?:le |mon |les |mes |combien de |nombre de )?(ticket moyen|panier moyen|couverts|clients) (?:des|les|du|le|de tous les|tous les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s? (?=(?:de |d |en |au mois |cette annee|l an|depuis |ce mois|(?:le |du )mois|(?:le |du )trimestre|ce trimestre))(?!(?:de |d )?(?:la semaine|cette semaine|avant|apres))/,
      "$1 moyen des $2s ",
    )
    // « Combien j'ai fait le week-end l'an dernier ? ».
    .replace(
      /^combien (?:est ce que )?(?:j ai|on a|nous avons|je|on) (?:fait|vendu|gagne|fais|vends?) (?:le|les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s? (?=(?:de |d |en |cette annee|l an|depuis |ce mois|(?:le |du )mois|(?:le |du )trimestre|ce trimestre))(?!(?:de |d )?(?:la semaine|cette semaine|avant|apres))/,
      "ca moyen des $1s ",
    )
    .replace(/^(ticket|panier) moyen moyen /, "$1 moyen ")
    .replace(
      /^combien (?:je|on) (?:fais|fait|vends|vend) (?:le|les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?$/,
      "ca moyen le $1",
    )
    .replace(
      /^(?:la )?(?:part|repartition) (?:de |du ca de )?(?:chaque|chacun des|mes|des) (?:restaurants?|etablissements?|adresses?)(?: dans le (?:ca|chiffre|total))?/,
      "ca par restaurant",
    )
    // « Achats boisson nov » : ce rayon seul, et non tous les achats.
    .replace(
      /^((?:les |mes )?(?:factures?|achats?)) (?=(?:viandes?|boissons?|alcools?|legumes?|fruits?|poissons?|vins?|bieres?|epicerie|cremerie|surgeles?)(?= |$))/,
      "$1 de ",
    )
    // « Salaire Camille » : la même question que « salaire de Camille ».
    .replace(/^(?:le )?(salaire|fiche de paie|paie) ([a-z]{3,})$/, (tout, quoi: string, qui: string) =>
      MOTS_DE_PERIODE.has(qui) ||
      /^(?:moyens?|brut|net|charge|minimum|maximum|mini|maxi|total|patron|gerant|equipe|horaire)$/.test(qui)
        ? tout
        : `${quoi} de ${qui}`,
    )
    // « De plus que l'an dernier en novembre » : novembre face au même mois un an avant, et non ce mois-ci.
    .replace(
      /(?<= |^)(?:que|qu) (l an dernier|l annee derniere|l an passe|l annee passee) ((?:en|depuis) [a-z]+(?: 20\d\d)?)$/,
      "$2 par rapport a $1",
    )
    .replace(
      /^(?:une? |la |les )?(?:projections?|previsions?|estimations?) (?:de |a |pour |jusqu a )?(?:la )?fin (?:de l |d )annee$/,
      "prevision du ca de cette annee",
    )
    .replace(
      /(?<= |^)si (?:je |on |nous )?perd(?:s|ons)? (\d{1,5} (?:couverts?|clients?))(?= |$)/,
      "si j ai $1 de moins",
    );
