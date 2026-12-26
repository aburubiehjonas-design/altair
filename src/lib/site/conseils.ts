/**
 * Conseils pratiques du site public (référencement, 21/12/2026) : des articles qui répondent aux questions que les
 * restaurateurs tapent dans Google (températures, traçabilité, plan de maîtrise sanitaire, durée du travail HCR, coût
 * matière…), chacun relié au module ALTAIR qui fait le travail.
 *
 * RÈGLES : chaque repère réglementaire cite sa source et la date à laquelle elle a été relue (`checkedOn`) ; ALTAIR n'y
 * est décrit que par des fonctions déjà présentes dans `catalog.ts`. Aucun nom de logiciel concurrent, aucun prix,
 * aucune promesse sur le prix, aucun avis, aucun nom de restaurant. Ces pages informent : elles ne remplacent ni les
 * textes officiels ni l'avis d'un professionnel, et le disent.
 */
import { moduleBySlug, type ModuleSlug, type Shot } from "./catalog";
import { frDeep } from "./typo";

export interface ConseilSource {
  label: string;
  url?: string;
}

/** Rubriques de l'index des conseils, dans l'ordre d'affichage. */
export const CONSEIL_THEMES = [
  { key: "hygiene", title: "Hygiène et cuisine" },
  { key: "equipe", title: "Équipe et obligations" },
  { key: "achats", title: "Achats et coûts" },
] as const;

export interface Conseil {
  slug: string;
  /** Lien court (index, liens « à lire aussi »). */
  label: string;
  /** Balise <title> (sans « · ALTAIR », ajouté par le gabarit). */
  metaTitle: string;
  metaDescription: string;
  h1: string;
  lead: string;
  module: ModuleSlug;
  /** Rubrique de l'index : ce que le lecteur cherche, pas le module qui y répond. */
  theme: (typeof CONSEIL_THEMES)[number]["key"];
  /** Écran d'ALTAIR montré dans la fiche : nom d'une capture du module (« /site/<nom>-d.webp »). */
  capture: string;
  /** Ce que le module fait à la place du papier, en une phrase. */
  altair: string;
  sections: {
    h2: string;
    paragraphs: string[];
    bullets?: string[];
    table?: { head: [string, string]; rows: [string, string][] };
  }[];
  faq: { q: string; a: string }[];
  sources: ConseilSource[];
  /** Date (AAAA-MM-JJ) de la dernière relecture des sources. */
  checkedOn: string;
}

export const CONSEILS: Conseil[] = frDeep<Conseil[]>([
  {
    slug: "temperatures-conservation-restaurant",
    label: "Températures de conservation en restaurant",
    module: "haccp",
    theme: "hygiene",
    capture: "haccp_releves",
    metaTitle: "Températures de conservation en restaurant : tableau",
    metaDescription:
      "Viandes, volailles, plats préparés à l'avance, surgelés : les températures maximales de conservation en restaurant, et comment les relever chaque jour.",
    h1: "Températures de conservation : le tableau à afficher en cuisine.",
    lead: "Chaque denrée a sa température maximale. Voici les repères officiels les plus utiles en restaurant, et la façon la plus simple de prouver qu'ils sont respectés.",
    altair:
      "Le module HACCP d'ALTAIR donne à chaque frigo et chaque congélateur sa plage, note l'heure et la personne de chaque relevé et signale tout écart.",
    sections: [
      {
        h2: "Les températures maximales à connaître",
        paragraphs: [
          "Pour les denrées d'origine animale, les températures viennent de l'arrêté du 21 décembre 2009 et du règlement (CE) n° 853/2004 ; pour les autres denrées, de l'arrêté du 8 octobre 2013. Si le fabricant indique une température plus basse sur l'emballage, c'est elle qui s'applique.",
        ],
        table: {
          head: ["Denrée", "Température maximale"],
          rows: [
            ["Viandes hachées et viandes séparées mécaniquement", "+2 °C"],
            ["Poissons et produits de la pêche frais ou décongelés, crustacés et coquillages cuits", "+2 °C"],
            ["Abats d'ongulés domestiques et de gibier", "+3 °C"],
            ["Plats cuisinés à l'avance, conservés au froid", "+3 °C"],
            ["Préparations de viande, volailles, lapins, ovoproduits, lait cru", "+4 °C"],
            ["Viandes d'ongulés découpées en morceaux", "+4 °C"],
            ["Végétaux très périssables (crudités, salades prêtes à l'emploi…)", "+4 °C"],
            ["Viandes d'ongulés en carcasses ou gros morceaux", "+7 °C"],
            ["Denrées périssables", "+8 °C"],
            ["Glaces, crèmes glacées, viandes hachées surgelées, produits de la pêche surgelés", "−18 °C"],
            ["Autres denrées congelées", "−12 °C"],
            ["Plats servis chauds (maintien au chaud)", "+63 °C au minimum"],
          ],
        },
      },
      {
        h2: "Combien de relevés par jour ?",
        paragraphs: [
          "Aucun texte n'impose un nombre précis de relevés : c'est votre plan de maîtrise sanitaire qui le fixe. Dans la plupart des cuisines, on relève chaque enceinte froide au moins deux fois par jour, par exemple à l'ouverture et avant le service du soir, et à chaque livraison.",
          "Ce qui compte le jour du contrôle : des relevés réguliers, datés, signés, et une trace de ce que vous avez fait quand une température était hors plage (produit déplacé, jeté, frigo réparé).",
        ],
        bullets: [
          "Relevez la température affichée et, de temps en temps, celle d'un produit avec un thermomètre à sonde.",
          "Notez toujours l'action menée en cas d'écart, pas seulement le chiffre.",
          "Vérifiez votre thermomètre régulièrement, par exemple dans un bain d'eau et de glace qui doit indiquer 0 °C.",
        ],
      },
    ],
    faq: [
      {
        q: "À quelle température doit être une chambre froide de restaurant ?",
        a: "Elle doit être réglée pour respecter la température la plus basse des denrées qu'elle contient : +3 °C si elle stocke des plats préparés à l'avance, +2 °C pour la viande hachée. Beaucoup de cuisines la règlent entre 0 et +3 °C.",
      },
      {
        q: "Combien de temps garder les relevés de température ?",
        a: "Aucune durée unique n'est fixée par les textes. Gardez-les au moins aussi longtemps que la durée de vie des produits concernés, et plus longtemps si votre plan de maîtrise sanitaire le prévoit. Dans ALTAIR, l'historique reste consultable et s'exporte en PDF.",
      },
    ],
    sources: [
      {
        label:
          "Arrêté du 21 décembre 2009 relatif aux règles sanitaires applicables au commerce de détail (annexes I et II)",
      },
      { label: "Règlement (CE) n° 853/2004" },
      { label: "Arrêté du 8 octobre 2013 (denrées autres que d'origine animale)" },
      { label: "Santé.fr, « Température de conservation des aliments »", url: "https://www.sante.fr/node/1268397" },
    ],
    checkedOn: "2026-12-21",
  },
  {
    slug: "tracabilite-alimentaire-restaurant",
    label: "Traçabilité alimentaire en restaurant",
    module: "haccp",
    theme: "hygiene",
    capture: "haccp_tracabilite",
    metaTitle: "Traçabilité en restaurant : quoi garder, combien",
    metaDescription:
      "Étiquettes, bons de livraison, numéros de lot : ce que la traçabilité demande à un restaurant, combien de temps garder chaque preuve, et sans classeur.",
    h1: "Traçabilité : garder la bonne preuve, le bon temps.",
    lead: "En cas d'alerte sur un produit, vous devez pouvoir dire d'où il vient et quand vous l'avez reçu. Voici ce qu'il faut garder, et pendant combien de temps.",
    altair:
      "Dans ALTAIR, vous photographiez l'étiquette : le lot et la date limite y sont lus quand ils sont lisibles, vous vérifiez, et le produit se retrouve en quelques secondes. Chaque matin, les rappels officiels de RappelConso sont comparés à vos produits.",
    sections: [
      {
        h2: "Ce que dit la règle",
        paragraphs: [
          "Le règlement (CE) n° 178/2002 (article 18) demande à tout professionnel de l'alimentation d'être capable d'identifier qui lui a fourni chaque denrée. Pour un restaurant qui sert le client final, c'est la traçabilité « amont » : fournisseur, produit, lot, date de réception.",
        ],
        bullets: [
          "Les factures et bons de livraison, qui prouvent qui vous a livré et quand.",
          "Les étiquettes des produits d'origine animale (viandes, poissons, œufs, produits laitiers), qui portent le lot et l'estampille sanitaire.",
          "Les étiquettes de vos propres préparations : nom, date de fabrication, date limite.",
        ],
      },
      {
        h2: "Combien de temps garder chaque preuve",
        paragraphs: [
          "Les durées couramment retenues pour un restaurant, d'après la note de service du ministère de l'Agriculture sur la traçabilité :",
        ],
        table: {
          head: ["Produit", "Durée de conservation des preuves"],
          rows: [
            [
              "Produits très périssables (date limite de moins de 3 mois) ou sans date (fruits, légumes en vrac)",
              "6 mois après la livraison ou la fabrication",
            ],
            ["Produits sans date de durabilité (vin, par exemple)", "5 ans"],
            ["Produits dont la date de durabilité dépasse 5 ans", "Durée de cette date + 6 mois"],
            ["Règle générale pour les autres produits", "5 ans au moins"],
          ],
        },
      },
      {
        h2: "La méthode la plus simple",
        paragraphs: [
          "Garder des étiquettes découpées dans un classeur fonctionne, mais se perd et se mouille. Une photo datée de chaque étiquette, rangée avec la réception du jour, vaut la même preuve et se retrouve en quelques secondes le jour d'une alerte ou d'un contrôle.",
        ],
      },
    ],
    faq: [
      {
        q: "Peut-on photographier les étiquettes au lieu de les garder ?",
        a: "Oui, à condition que la photo soit lisible (lot, date limite, estampille) et datée, et que vous puissiez la retrouver rapidement. C'est la méthode qu'utilise le module HACCP d'ALTAIR.",
      },
      {
        q: "Faut-il tracer les fruits et légumes ?",
        a: "Oui : vous devez pouvoir dire qui vous les a livrés. La facture ou le bon de livraison suffit en général, à garder 6 mois pour les produits frais.",
      },
    ],
    sources: [
      { label: "Règlement (CE) n° 178/2002, article 18" },
      {
        label: "Ministère de l'Agriculture, note de service DGAL/SDSSA/N2005-8205 du 17 août 2005 sur la traçabilité",
        url: "https://info.agriculture.gouv.fr/boagri/instruction-N2005-8205/telechargement",
      },
      {
        label: "GHR, « Combien de temps les restaurateurs doivent-ils conserver les étiquettes ? »",
        url: "https://www.ghr.fr/reglementation-fiscalite/hygiene/combien-de-temps-les-restaurateurs-doivent-ils-conserver-les-etiquettes-des",
      },
    ],
    checkedOn: "2026-12-21",
  },
  {
    slug: "plan-de-maitrise-sanitaire-restaurant",
    label: "Plan de maîtrise sanitaire (PMS)",
    module: "haccp",
    theme: "hygiene",
    capture: "haccp_nettoyage",
    metaTitle: "Plan de maîtrise sanitaire d'un restaurant : contenu",
    metaDescription:
      "Ce que doit contenir le plan de maîtrise sanitaire (PMS) d'un restaurant : bonnes pratiques, plan HACCP, traçabilité, non-conformités et preuves.",
    h1: "Le plan de maîtrise sanitaire, expliqué simplement.",
    lead: "Le PMS, c'est le dossier qui décrit comment votre restaurant garantit la sécurité des aliments, et les preuves que vous le faites vraiment. Voici ce qu'il contient.",
    altair:
      "Le module HACCP d'ALTAIR range votre plan de maîtrise sanitaire et toutes ses preuves (relevés, nettoyage, réceptions, traçabilité) dans un dossier prêt pour le contrôle.",
    sections: [
      {
        h2: "Pourquoi un PMS est obligatoire",
        paragraphs: [
          "Le règlement (CE) n° 852/2004 impose à tout exploitant du secteur alimentaire des procédures fondées sur les principes HACCP. En France, l'ensemble de ces procédures et de leurs preuves s'appelle le plan de maîtrise sanitaire. C'est ce que l'inspecteur demande en premier lors d'un contrôle.",
        ],
      },
      {
        h2: "Les quatre parties d'un PMS",
        paragraphs: [],
        bullets: [
          "Les bonnes pratiques d'hygiène : formation du personnel, tenue, lavage des mains, nettoyage et désinfection, lutte contre les nuisibles, eau, maintenance des équipements, températures.",
          "Le plan HACCP : l'analyse des dangers de vos préparations, les étapes à surveiller (cuisson, refroidissement, conservation) et leurs limites.",
          "La traçabilité : savoir d'où vient chaque produit et retrouver ses étiquettes.",
          "La gestion des non-conformités : ce que vous faites quand un produit ou une température n'est pas conforme, et la procédure de retrait en cas d'alerte.",
        ],
      },
      {
        h2: "Les preuves à tenir à jour",
        paragraphs: [
          "Un PMS sans preuves ne vaut pas grand-chose. Au quotidien, ce sont les enregistrements qui comptent :",
        ],
        bullets: [
          "Relevés de température des enceintes froides et des produits.",
          "Plan de nettoyage coché, avec la date et la personne.",
          "Contrôle des livraisons : température, état, quantités.",
          "Suivi du refroidissement rapide et de la remise en température.",
          "Étiquettes de traçabilité et étiquettes de vos préparations.",
          "Attestations de formation à l'hygiène du personnel.",
        ],
      },
      {
        h2: "Le guide de bonnes pratiques, votre point de départ",
        paragraphs: [
          "Le guide de bonnes pratiques d'hygiène de la restauration commerciale, validé par les pouvoirs publics, propose une analyse des dangers déjà faite pour les préparations courantes. Le suivre simplifie beaucoup votre PMS : vous n'avez à détailler que ce qui est propre à votre cuisine.",
        ],
      },
    ],
    faq: [
      {
        q: "Un petit restaurant doit-il avoir un PMS ?",
        a: "Oui, tout établissement qui prépare ou sert des aliments est concerné. Le PMS d'un petit restaurant peut être court, mais il doit exister et être appliqué.",
      },
      {
        q: "Le PMS peut-il être numérique ?",
        a: "Oui. Aucun texte n'impose le papier : ce qui compte, c'est que les documents et les enregistrements soient complets, datés et présentables le jour du contrôle.",
      },
    ],
    sources: [
      { label: "Règlement (CE) n° 852/2004 relatif à l'hygiène des denrées alimentaires, article 5" },
      { label: "Guide de bonnes pratiques d'hygiène et d'application des principes HACCP, restauration commerciale" },
    ],
    checkedOn: "2026-12-21",
  },
  {
    slug: "refroidissement-rapide-restaurant",
    label: "Refroidissement rapide et remise en température",
    module: "haccp",
    theme: "hygiene",
    capture: "haccp",
    metaTitle: "Refroidissement rapide en restaurant : règles et suivi",
    metaDescription:
      "De +63 °C à moins de +10 °C en moins de deux heures : les règles du refroidissement rapide et de la remise en température, et comment les tracer.",
    h1: "Refroidissement rapide : deux heures pour passer sous +10 °C.",
    lead: "Un plat cuisiné à l'avance doit traverser très vite les températures où les bactéries se multiplient. Voici les repères à suivre, et comment le prouver.",
    altair:
      "Le module HACCP d'ALTAIR suit chaque refroidissement et chaque remise en température pas à pas, avec l'heure de début, de fin et la température atteinte.",
    sections: [
      {
        h2: "Les deux repères à connaître",
        paragraphs: [
          "Refroidissement rapide : passer de +63 °C à moins de +10 °C à cœur en moins de deux heures, puis stocker à +3 °C au plus. Remise en température : remonter à +63 °C à cœur en moins d'une heure.",
          "L'arrêté du 21 décembre 2009 les impose en restauration collective. En restauration commerciale, ce sont les repères du guide de bonnes pratiques d'hygiène, sauf autre délai justifié par votre propre analyse des dangers.",
        ],
      },
      {
        h2: "Comment y arriver en cuisine",
        paragraphs: [],
        bullets: [
          "Utilisez une cellule de refroidissement rapide : un frigo classique ne refroidit pas assez vite.",
          "Répartissez les préparations dans des bacs peu profonds plutôt qu'en grosses masses.",
          "Mesurez la température à cœur avec une sonde, au début et à la fin.",
          "Étiquetez le plat refroidi avec sa date de fabrication et sa date limite.",
        ],
      },
      {
        h2: "Ce qu'il faut enregistrer",
        paragraphs: [
          "Pour chaque fournée : le produit, l'heure et la température de début, l'heure et la température de fin, la personne, et l'action menée si le délai n'a pas été tenu.",
        ],
      },
    ],
    faq: [
      {
        q: "Peut-on refroidir un plat à température ambiante avant de le mettre au frigo ?",
        a: "Non. Laisser refroidir à température ambiante fait justement stagner le plat dans la zone où les bactéries se multiplient. Il faut une cellule de refroidissement.",
      },
      {
        q: "Combien de fois peut-on réchauffer un plat ?",
        a: "Une seule remise en température est la règle de bonne pratique : un plat remis en température et non servi ne se refroidit pas une seconde fois.",
      },
    ],
    sources: [
      { label: "Arrêté du 21 décembre 2009, annexe IV (restauration collective)" },
      { label: "Guide de bonnes pratiques d'hygiène et d'application des principes HACCP, restauration commerciale" },
    ],
    checkedOn: "2026-12-21",
  },
  {
    slug: "duree-du-travail-restaurant-hcr",
    label: "Durée du travail en restaurant (HCR)",
    module: "rh-planning",
    theme: "equipe",
    capture: "planning",
    metaTitle: "Durée du travail en restaurant : règles HCR",
    metaDescription:
      "Durée maximale par jour et par semaine, repos quotidien et jours de repos : les règles de la convention HCR à respecter en faisant le planning.",
    h1: "Durée du travail en restauration : les règles HCR.",
    lead: "Faire un planning de restaurant, c'est d'abord respecter les maximums et les repos de la convention collective des hôtels, cafés, restaurants. Voici les repères essentiels.",
    altair:
      "Le planning d'ALTAIR compte les heures de chaque salarié pendant que vous le faites et signale les journées trop longues et les repos trop courts. Il informe, il ne bloque pas.",
    sections: [
      {
        h2: "Durée maximale par jour",
        paragraphs: ["La convention collective HCR fixe des maximums différents selon le poste :"],
        table: {
          head: ["Poste", "Durée maximale par jour"],
          rows: [
            ["Cuisinier", "11 h"],
            ["Autres salariés (salle, plonge, bar…)", "11 h 30"],
            ["Personnel de réception", "12 h"],
            ["Personnel administratif hors du lieu d'exploitation", "10 h"],
          ],
        },
      },
      {
        h2: "Durée maximale par semaine",
        paragraphs: [
          "Jamais plus de 48 heures sur une même semaine, et pas plus de 46 heures en moyenne sur 12 semaines consécutives.",
        ],
      },
      {
        h2: "Les repos à respecter",
        paragraphs: [],
        bullets: [
          "Repos quotidien : 11 heures consécutives au moins entre deux journées (article L3131-1 du Code du travail), 12 heures pour les moins de 18 ans. Pour certains saisonniers logés ou habitant tout près, la convention permet 10 heures, avec un repos en compensation.",
          "Repos hebdomadaire : deux jours par semaine dans la convention HCR. Dans un établissement permanent, au moins un jour et demi chaque semaine, la demi-journée restante pouvant être reportée dans la limite de deux jours par mois.",
          "Un jour de repos isolé dure au moins 35 heures consécutives (24 heures + 11 heures de repos quotidien).",
        ],
      },
    ],
    faq: [
      {
        q: "Un cuisinier peut-il travailler 12 heures dans la journée ?",
        a: "Non : la convention HCR limite la journée d'un cuisinier à 11 heures. Les autres salariés de salle peuvent aller jusqu'à 11 heures 30.",
      },
      {
        q: "Combien de jours de repos en restauration ?",
        a: "Deux jours par semaine selon la convention HCR. Un établissement permanent doit en donner au moins un et demi chaque semaine et peut reporter la demi-journée restante.",
      },
    ],
    sources: [
      {
        label:
          "Convention collective nationale des hôtels, cafés, restaurants (IDCC 1979) et son avenant n° 2 du 5 février 2007",
      },
      { label: "Code du travail, article L3131-1" },
      {
        label: "GHR, « L'encadrement de la durée du travail : les notions générales »",
        url: "https://www.ghr.fr/social/les-obligations-liees-a-l-execution-du-contrat-de-travail/l-encadrement-de-la-duree-du-travail/les-notions-generales",
      },
    ],
    checkedOn: "2026-12-25",
  },
  {
    slug: "faire-planning-restaurant",
    label: "Faire le planning d'un restaurant",
    module: "rh-planning",
    theme: "equipe",
    capture: "planning",
    metaTitle: "Faire le planning d'un restaurant : la méthode",
    metaDescription:
      "Besoins par service, coupures, repos, heures contractuelles, publication : une méthode en six étapes pour faire le planning d'un restaurant sans erreur.",
    h1: "Faire le planning d'un restaurant, en six étapes.",
    lead: "Un bon planning couvre chaque service, respecte les contrats et les repos, et arrive à temps chez l'équipe. Voici une méthode simple, semaine après semaine.",
    altair:
      "Avec ALTAIR, le planning se construit par glisser-déposer, les heures se comptent toutes seules et chaque salarié reçoit le sien sur son téléphone.",
    sections: [
      {
        h2: "La méthode",
        paragraphs: [],
        bullets: [
          "1. Listez les besoins par service : combien de personnes en cuisine, en salle et au bar, midi et soir, jour par jour.",
          "2. Partez de la semaine type : les horaires habituels de chacun, que vous ajustez plutôt que de tout refaire.",
          "3. Placez d'abord les absences connues : congés, repos fixes, formations, arrêts.",
          "4. Respectez les heures du contrat de chacun et les maximums de la convention HCR (11 heures par jour pour un cuisinier, 48 heures par semaine au plus).",
          "5. Vérifiez les repos : 11 heures entre deux journées, deux jours de repos par semaine, coupures raisonnables.",
          "6. Publiez le planning à l'avance et prévenez l'équipe de tout changement.",
        ],
      },
      {
        h2: "Prévenir l'équipe à temps",
        paragraphs: [
          "Le Code du travail prévoit qu'un salarié à temps partiel soit prévenu au moins sept jours ouvrés avant une modification de la répartition de ses horaires, sauf délai différent prévu par un accord. Publier le planning tôt évite les conflits et les erreurs de pointage.",
        ],
      },
      {
        h2: "Suivre les heures réellement faites",
        paragraphs: [
          "Le planning prévu n'est que la moitié du travail : ce sont les heures pointées qui servent à la paie. Comparer chaque semaine le prévu et le réel permet de repérer tôt les heures supplémentaires et d'envoyer au comptable un export juste en fin de mois.",
        ],
      },
    ],
    faq: [
      {
        q: "Quand publier le planning d'un restaurant ?",
        a: "Le plus tôt possible, idéalement une à deux semaines à l'avance. Pour les temps partiels, toute modification doit être annoncée au moins sept jours ouvrés avant, sauf accord prévoyant un autre délai.",
      },
      {
        q: "Comment éviter les erreurs d'heures supplémentaires ?",
        a: "En comptant les heures pendant que vous faites le planning, puis en comparant avec les heures pointées. Le planning d'ALTAIR fait ces deux calculs pour vous.",
      },
    ],
    sources: [
      { label: "Code du travail, articles L3123-11 et L3123-31 (temps partiel, délai de prévenance)" },
      { label: "Convention collective nationale des hôtels, cafés, restaurants (IDCC 1979)" },
    ],
    checkedOn: "2026-12-21",
  },
  {
    slug: "calcul-cout-matiere-restaurant",
    label: "Calculer le coût matière d'un plat",
    module: "achats",
    theme: "achats",
    capture: "fiches_techniques",
    metaTitle: "Calculer le coût matière d'un plat au restaurant",
    metaDescription:
      "La formule du coût matière (food cost), le coefficient multiplicateur et un exemple chiffré pas à pas pour fixer le prix de vente de vos plats.",
    h1: "Le coût matière d'un plat, calculé pas à pas.",
    lead: "Savoir ce que coûte vraiment chaque assiette, c'est la base pour fixer un prix de vente juste. Voici la formule, le coefficient et un exemple complet.",
    altair:
      "Les fiches techniques d'ALTAIR calculent le coût de chaque portion à partir des prix de vos produits, avec les allergènes et la photo du dressage.",
    sections: [
      {
        h2: "Les deux formules",
        paragraphs: [
          "Coût matière d'un plat = somme du coût de chaque ingrédient, pour la quantité réellement utilisée (pertes d'épluchage et de parage comprises), hors taxes.",
          "Ratio de coût matière = coût matière hors taxes ÷ prix de vente hors taxes. On l'exprime en pourcentage : c'est la part du prix de vente qui part dans les ingrédients.",
        ],
      },
      {
        h2: "Un exemple complet",
        paragraphs: [
          "Un plat dont les ingrédients coûtent 4,20 € hors taxes est vendu 18,70 € sur place. Le prix de vente hors taxes, avec une TVA à 10 % pour la vente à consommer sur place, est de 18,70 € ÷ 1,10 = 17,00 €. Le ratio de coût matière est donc de 4,20 ÷ 17,00, soit environ 24,7 %.",
          "Le coefficient multiplicateur fait le chemin inverse : prix de vente hors taxes ÷ coût matière. Ici, 17,00 ÷ 4,20, soit un coefficient d'environ 4,05.",
        ],
      },
      {
        h2: "Les erreurs qui faussent le calcul",
        paragraphs: [],
        bullets: [
          "Oublier les pertes : 1 kg de poisson entier ne donne pas 1 kg de filets.",
          "Garder un vieux prix d'achat : le coût d'une fiche doit suivre les dernières factures.",
          "Oublier les petits ingrédients : huile, beurre, assaisonnement, garniture.",
          "Comparer un prix TTC à un coût HT : on compare toujours hors taxes avec hors taxes.",
        ],
      },
    ],
    faq: [
      {
        q: "Quel est un bon ratio de coût matière en restaurant ?",
        a: "Il n'existe pas de chiffre officiel : il dépend du type de cuisine, du prix moyen et des autres charges. L'important est de le connaître plat par plat et de le suivre dans le temps.",
      },
      {
        q: "Quelle TVA utiliser pour le prix hors taxes ?",
        a: "En France, la vente de plats à consommer sur place est en général à 10 %, les boissons alcoolisées à 20 %. Vérifiez le taux de chaque produit avec votre expert-comptable.",
      },
    ],
    sources: [{ label: "Code général des impôts, article 279 (taux de TVA de 10 % en restauration)" }],
    checkedOn: "2026-12-21",
  },
  {
    slug: "commande-fournisseur-restaurant",
    label: "Bien commander chez ses fournisseurs",
    module: "achats",
    theme: "achats",
    capture: "achats_catalogue",
    metaTitle: "Commandes fournisseurs en restaurant : la méthode",
    metaDescription:
      "Stock minimum, jours de livraison, heure limite, franco, contrôle à réception, avoirs : comment organiser les commandes fournisseurs d'un restaurant.",
    h1: "Commandes fournisseurs : commander juste, recevoir juste.",
    lead: "Trop commander, c'est de la perte ; pas assez, c'est une rupture en plein service. Voici une méthode simple pour organiser les commandes d'un restaurant.",
    altair:
      "Le module Achats d'ALTAIR envoie le bon de commande au fournisseur par e-mail, prépare la réception sur tablette et propose une demande d'avoir quand il manque quelque chose.",
    sections: [
      {
        h2: "Avant de commander",
        paragraphs: [],
        bullets: [
          "Fixez un stock minimum pour chaque produit : la quantité en dessous de laquelle vous recommandez.",
          "Notez pour chaque fournisseur ses jours de livraison, son heure limite de commande et son franco (le montant minimum pour être livré sans frais).",
          "Regroupez vos commandes par fournisseur pour atteindre le franco sans surstocker.",
        ],
      },
      {
        h2: "Un bon de commande clair",
        paragraphs: [
          "Un bon de commande écrit évite les malentendus : votre numéro de client, la date de livraison souhaitée, chaque produit avec sa référence, son conditionnement, la quantité et le prix convenu. Il sert ensuite de référence pour contrôler la livraison et la facture.",
        ],
      },
      {
        h2: "À la réception",
        paragraphs: [],
        bullets: [
          "Comparez la livraison au bon de commande : produits, quantités, prix.",
          "Contrôlez la température des produits frais et surgelés et l'état des emballages.",
          "Notez tout de suite ce qui manque ou ce qui est refusé, et demandez l'avoir au fournisseur.",
          "Rangez en premier les produits froids, puis appliquez la règle du premier entré, premier sorti.",
        ],
      },
    ],
    faq: [
      {
        q: "À quelle fréquence faire l'inventaire d'un restaurant ?",
        a: "Au moins une fois par mois pour calculer le coût matière réel, et plus souvent pour les produits chers ou très périssables.",
      },
      {
        q: "Que faire si la livraison ne correspond pas à la commande ?",
        a: "Notez l'écart sur le bon de livraison en présence du livreur si possible, puis demandez un avoir au fournisseur. Gardez la trace de la demande jusqu'à la réception de l'avoir.",
      },
    ],
    sources: [{ label: "Bonnes pratiques de gestion des achats en restauration" }],
    checkedOn: "2026-12-21",
  },
  {
    slug: "embauche-restaurant-dpae-registre",
    label: "Embaucher en restaurant : DPAE et registre",
    module: "rh-planning",
    theme: "equipe",
    capture: "equipe",
    metaTitle: "Embaucher en restaurant : DPAE, registre, contrat",
    metaDescription:
      "Déclaration préalable à l'embauche, registre unique du personnel, contrat écrit, visite d'information : les démarches à faire pour chaque embauche.",
    h1: "Embaucher en restaurant : les démarches, dans l'ordre.",
    lead: "Chaque embauche, même pour un extra d'un soir, déclenche les mêmes obligations. Voici la liste, dans l'ordre où les faire.",
    altair:
      "Avec ALTAIR, la fiche du salarié prépare la déclaration, remplit le registre unique du personnel et range le contrat et les documents au même endroit.",
    sections: [
      {
        h2: "1. La déclaration préalable à l'embauche (DPAE)",
        paragraphs: [
          "Elle se fait auprès de l'Urssaf avant que le salarié commence, au plus tôt dans les huit jours qui précèdent l'embauche (articles L1221-10 et R1221-5 du Code du travail). Elle est obligatoire pour tous les contrats, extras compris.",
        ],
      },
      {
        h2: "2. Le registre unique du personnel",
        paragraphs: [
          "Chaque salarié y est inscrit dans l'ordre des embauches, avec ses nom, prénoms, nationalité, date de naissance, emploi, qualification, type de contrat, dates d'entrée et de sortie (articles L1221-13 et D1221-23 du Code du travail). Il peut être tenu sous forme numérique et doit pouvoir être présenté à l'inspection du travail.",
        ],
      },
      {
        h2: "3. Le contrat et les premiers jours",
        paragraphs: [],
        bullets: [
          "Un contrat écrit est obligatoire pour un CDD, un extra ou un temps partiel ; il doit être remis au salarié dans les délais prévus par la loi.",
          "La visite d'information et de prévention auprès du service de santé au travail, dans les délais prévus selon le poste.",
          "Pour un salarié étranger, la vérification de son autorisation de travail avant l'embauche.",
          "L'inscription à la mutuelle d'entreprise et la remise des documents d'accueil.",
        ],
      },
    ],
    faq: [
      {
        q: "Faut-il faire une DPAE pour un extra d'un soir ?",
        a: "Oui. Chaque contrat d'extra, même d'une seule journée, doit être déclaré avant le début du travail.",
      },
      {
        q: "Le registre unique du personnel peut-il être numérique ?",
        a: "Oui, à condition qu'il contienne toutes les mentions obligatoires, qu'il soit tenu dans l'ordre des embauches et qu'il puisse être présenté à tout moment lors d'un contrôle.",
      },
    ],
    sources: [
      { label: "Code du travail, articles L1221-10 et R1221-5 (déclaration préalable à l'embauche)" },
      { label: "Code du travail, articles L1221-13 et D1221-23 (registre unique du personnel)" },
    ],
    checkedOn: "2026-12-21",
  },
  {
    slug: "controle-hygiene-restaurant",
    label: "Préparer un contrôle d'hygiène",
    module: "haccp",
    theme: "hygiene",
    capture: "haccp_visite",
    metaTitle: "Contrôle d'hygiène au restaurant : s'y préparer",
    metaDescription:
      "Les documents que l'inspecteur demande, les quatre niveaux d'Alim'confiance et ce qu'ils entraînent : comment préparer un contrôle d'hygiène au restaurant.",
    h1: "Contrôle d'hygiène : être prêt tous les jours, pas la veille.",
    lead: "L'inspecteur peut venir sans prévenir, pendant vos heures d'ouverture. Voici ce qu'il regarde, les papiers qu'il demande et ce que devient le résultat.",
    altair:
      "La visite blanche d'ALTAIR relit vos 30 derniers jours et montre ce qu'il reste à corriger. Le jour venu, un accès en lecture seule donne tout votre historique à l'inspecteur.",
    sections: [
      {
        h2: "Les documents à avoir sous la main",
        paragraphs: [
          "Rangez-les au même endroit, dans un classeur ou un dossier numérique que l'inspecteur peut parcourir facilement.",
        ],
        bullets: [
          "L'attestation de formation à l'hygiène : une personne formée au moins par établissement de restauration commerciale.",
          "Le plan de nettoyage et de désinfection, zone par zone, avec les produits et la fréquence.",
          "Le plan de lutte contre les nuisibles, avec le contrat et les passages du prestataire.",
          "Les relevés de température des enceintes froides, des refroidissements et des remises en température.",
          "Les contrôles à la réception : température, état, quantités, dates limites.",
          "Le suivi des huiles de friture et l'entretien des hottes.",
          "L'origine des viandes, et les coordonnées de vos fournisseurs.",
          "Ce que vous avez fait à chaque anomalie : produit jeté, frigo réparé, livraison refusée.",
        ],
      },
      {
        h2: "Les quatre niveaux d'Alim'confiance",
        paragraphs: [
          "Le résultat est publié sur le site Alim'confiance et y reste un an à partir du contrôle. L'afficher sur votre devanture n'est pas obligatoire.",
        ],
        table: {
          head: ["Niveau publié", "Ce que cela veut dire"],
          rows: [
            ["Très satisfaisant", "Conforme, ou petits défauts seulement"],
            ["Satisfaisant", "Un avertissement, sans sanction"],
            ["À améliorer", "Une mise en demeure : des corrections à faire dans un délai fixé"],
            [
              "À corriger de manière urgente",
              "Un risque pour le client : sanction, qui peut aller jusqu'à la fermeture",
            ],
          ],
        },
      },
      {
        h2: "Trois habitudes qui évitent la mauvaise surprise",
        paragraphs: [],
        bullets: [
          "Faites votre propre visite une fois par mois, avec les yeux d'un inspecteur : frigos, dates, sols, plonge, réserve, toilettes.",
          "Écrivez l'action menée à chaque écart. Un écart noté et corrigé rassure plus qu'une feuille sans aucun défaut.",
          "Montrez à deux personnes au moins où se trouve le dossier : vous ne serez pas toujours là.",
        ],
      },
    ],
    faq: [
      {
        q: "Un contrôle d'hygiène est-il annoncé ?",
        a: "Pas forcément. Il peut avoir lieu sans préavis pendant les heures d'ouverture, ou être programmé.",
      },
      {
        q: "Qui doit être formé à l'hygiène dans un restaurant ?",
        a: "En restauration commerciale, au moins une personne de l'établissement doit avoir suivi la formation de 14 heures. En est dispensé un professionnel qui a au moins trois ans d'expérience comme gestionnaire ou exploitant d'une entreprise alimentaire, ou un diplôme reconnu du métier, délivré après le 1er janvier 2006. Toutes les personnes qui manipulent des aliments doivent aussi recevoir des instructions d'hygiène.",
      },
      {
        q: "Faut-il refaire la formation à l'hygiène au bout de quelques années ?",
        a: "Non, aucun texte n'impose de la renouveler en restauration commerciale. Pour une nouvelle inscription, choisissez un organisme autorisé par le préfet de région : depuis le 1er février 2026, l'attestation porte le numéro de cette autorisation.",
      },
    ],
    sources: [
      {
        label:
          "Service-Public, « Où consulter les résultats des contrôles sanitaires des établissements alimentaires ? »",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F34201",
      },
      {
        label: "Justice.fr, « Règles d'hygiène dans la restauration et les commerces alimentaires »",
        url: "https://www.justice.fr/fiche/regles-hygiene-restauration-commerces-alimentaires",
      },
      {
        label: "L'Hôtellerie Restauration, « Documents obligatoires en cas de contrôle »",
        url: "https://www.lhotellerie-restauration.fr/sos-experts/documents-obligatoires-en-cas-de-controle",
      },
      {
        label: "Ministère de l'Agriculture, instruction DGAL/SDSSA/2026-185 du 3 avril 2026 (formation à l'hygiène)",
        url: "https://info.agriculture.gouv.fr/boagri/instruction-2026-185/telechargement",
      },
      { label: "Décret n° 2016-1750 du 15 décembre 2016 (publication des résultats des contrôles)" },
    ],
    checkedOn: "2026-12-25",
  },
  {
    slug: "affichage-obligatoire-restaurant",
    label: "Affichage obligatoire en restaurant",
    module: "administratif",
    theme: "equipe",
    capture: "administratif_affichage",
    metaTitle: "Affichage obligatoire en restaurant : la liste",
    metaDescription:
      "Carte et horaires, prix des boissons, origine des viandes, allergènes, licence, espace sans tabac, eau potable : ce qu'un restaurant doit afficher.",
    h1: "Affichage obligatoire : la liste, dehors et dedans.",
    lead: "Un restaurant doit informer ses clients sur les prix, les produits et la loi. Voici la liste, rangée par endroit, pour faire le tour de la salle en dix minutes.",
    altair:
      "Le module Administratif d'ALTAIR remplit vos affiches avec les informations de votre établissement, les imprime et note ce qui est déjà au mur.",
    sections: [
      {
        h2: "À l'extérieur",
        paragraphs: [],
        bullets: [
          "Les menus ou la carte du jour, pendant tout le service : au moins à partir de 11 h 30 pour le déjeuner et de 18 h pour le dîner.",
          "Le prix de cinq vins, ou de cinq boissons courantes si vous ne servez pas de vin.",
          "Pour un bar ou une brasserie : les prix des boissons et plats les plus servis, au comptoir et en salle, en lettres d'au moins 1,5 cm.",
          "Les horaires d'un menu qui n'est servi qu'à certaines heures.",
          "Le panneau « espace sans tabac », visible avant d'entrer.",
        ],
      },
      {
        h2: "À l'intérieur",
        paragraphs: [],
        bullets: [
          "Une carte identique à celle de l'extérieur. Un QR code seul ne suffit pas.",
          "La mention « prix service compris » quand un service est perçu, et si la boisson est comprise ou non dans les menus. Un couvert facturé s'indique aussi sur la carte.",
          "La mention que l'eau potable est offerte à qui la demande.",
          "L'étalage de boissons sans alcool, avec au moins dix bouteilles, si vous vendez des boissons.",
          "Le panneau qui indique votre licence, l'affiche sur la protection des mineurs et l'ivresse publique si vous servez de l'alcool.",
          "Les panneaux « espace sans tabac », à chaque entrée et dans la salle.",
        ],
      },
      {
        h2: "Sur la carte ou un document à disposition",
        paragraphs: [],
        bullets: [
          "Le pays d'origine des viandes de bœuf, de porc, de mouton et de volaille, sur place comme à emporter.",
          "Les allergènes de chaque plat, par écrit.",
          "Pour les vins : la contenance, la provenance et le prix taxes comprises.",
          "La mention « fait maison », seulement pour les plats qui le sont vraiment.",
        ],
      },
      {
        h2: "Écrire l'origine d'une viande",
        paragraphs: [
          "La formule dépend du parcours de l'animal. Elle se lit sur la carte, sur une ardoise ou sur une affichette ; le pays figure sur l'étiquette ou la facture du fournisseur.",
        ],
        bullets: [
          "Animal né, élevé et abattu dans le même pays : « Origine : (pays) ».",
          "Bœuf passé par plusieurs pays : « Né et élevé : (pays) et abattu : (pays) ».",
          "Porc, mouton ou volaille passé par plusieurs pays : « Élevé : (pays) et abattu : (pays) ».",
        ],
      },
      {
        h2: "Et pour vos salariés",
        paragraphs: [
          "L'affichage destiné à l'équipe est une autre liste : inspection du travail, médecine du travail, consignes en cas d'incendie, horaires, convention collective. Placez-le dans un lieu où chacun passe, comme le vestiaire ou l'entrée du personnel.",
        ],
      },
    ],
    faq: [
      {
        q: "Peut-on remplacer la carte par un QR code ?",
        a: "Non, pas entièrement. D'après la répression des fraudes, un professionnel ne peut pas utiliser uniquement un QR code pour ses affichages obligatoires.",
      },
      {
        q: "Faut-il afficher l'origine de toutes les viandes ?",
        a: "Le bœuf, le porc, le mouton et la volaille sont concernés. L'obligation, reconduite en février 2025, n'a plus de date de fin et vaut aussi pour la vente à emporter et la livraison.",
      },
    ],
    sources: [
      {
        label: "Service-Public, « Réglementation dans un bar ou un restaurant »",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F22387",
      },
      {
        label: "DGCCRF, « Restaurants : droits et obligations des professionnels »",
        url: "https://www.economie.gouv.fr/dgccrf/les-fiches-pratiques/restaurants-droits-et-obligations-des-professionnels",
      },
      {
        label: "Service-Public Entreprendre, « Origine des viandes » (décret n° 2025-141 du 13 février 2025)",
        url: "https://entreprendre.service-public.gouv.fr/actualites/A18108",
      },
      { label: "Arrêté du 27 mars 1987 (affichage des prix) et décret n° 2002-1465 (origine des viandes)" },
    ],
    checkedOn: "2026-12-25",
  },
  {
    slug: "allergenes-restaurant",
    label: "Allergènes en restaurant",
    module: "achats",
    theme: "hygiene",
    capture: "fiches_techniques",
    metaTitle: "Allergènes en restaurant : les 14 à déclarer",
    metaDescription:
      "La liste des 14 allergènes, l'information écrite que chaque restaurant doit donner à ses clients et une méthode simple pour la tenir à jour.",
    h1: "Allergènes : les 14 à déclarer, par écrit.",
    lead: "Un client doit pouvoir savoir, sans avoir à insister, ce que contient son assiette. Voici la liste, la règle et une méthode qui tient dans le temps.",
    altair:
      "Les fiches techniques d'ALTAIR portent les allergènes de chaque produit. Le tableau de la carte se met à jour avec vos recettes, s'imprime daté ou s'ouvre par QR code.",
    sections: [
      {
        h2: "Les 14 allergènes",
        paragraphs: ["La liste est fixée par le règlement européen n° 1169/2011, dit « INCO » :"],
        bullets: [
          "Céréales contenant du gluten : blé, seigle, orge, avoine, épeautre, kamut.",
          "Crustacés, mollusques et poissons.",
          "Œufs, et lait (y compris le lactose).",
          "Arachides, soja et lupin.",
          "Fruits à coque : amandes, noisettes, noix, noix de cajou, pistaches…",
          "Céleri, moutarde et graines de sésame.",
          "Anhydride sulfureux et sulfites, à plus de 10 mg par kilo ou par litre : pensez au vin.",
        ],
      },
      {
        h2: "Ce que la règle demande",
        paragraphs: [
          "L'information est écrite. Elle figure sur la carte, ou dans un autre document que le client peut consulter librement ; dans ce cas, un écrit doit lui dire que ce document existe. Répondre à l'oral ne suffit pas.",
          "Elle est précise : pour chaque plat, on dit quel allergène il contient. Des logos conviennent si leur sens est expliqué de façon visible.",
          "Elle est à jour : une recette ou un fournisseur qui change, et la ligne du plat change avec.",
        ],
      },
      {
        h2: "Une méthode qui tient",
        paragraphs: [],
        bullets: [
          "Partez des produits, pas des plats : lisez l'étiquette de chaque produit une fois, et notez ses allergènes.",
          "Reliez chaque plat à ses produits, sans oublier les sauces, les fonds et les préparations.",
          "Relisez la fiche quand un fournisseur remplace un produit par un autre.",
          "Datez le tableau, et dites à l'équipe de salle où il se trouve.",
          "En cas d'allergie signalée, prévenez la cuisine et évitez les ustensiles partagés : la liste ne dit rien des traces laissées sur un plan de travail.",
        ],
      },
    ],
    faq: [
      {
        q: "Peut-on donner les allergènes à l'oral ?",
        a: "Non, pas seulement. L'information doit exister par écrit, sur la carte ou dans un document librement accessible aux clients.",
      },
      {
        q: "Faut-il signaler un plat sans allergène ?",
        a: "Non. Un plat dont vous êtes certain qu'il n'en contient aucun peut ne pas figurer dans le document. Tant que vous n'avez pas vérifié chaque produit, ne le présentez pas comme sans allergène.",
      },
    ],
    sources: [
      { label: "Règlement (UE) n° 1169/2011 (INCO), annexe II" },
      { label: "Décret n° 2015-447 du 17 avril 2015 (denrées non préemballées)" },
      {
        label: "Préfecture des Hauts-de-Seine (DDPP), « Allergènes alimentaires »",
        url: "https://www.hauts-de-seine.gouv.fr/contenu/telechargement/23858/169754/file/Allerg%C3%A8nes%20alimentaires%20X.pdf",
      },
    ],
    checkedOn: "2026-12-24",
  },
]);

export const conseilBySlug = (slug: string) => CONSEILS.find((c) => c.slug === slug);
/** Capture montrée dans la fiche, prise dans celles du module (même texte de remplacement que sa page). */
export const conseilShot = (c: Conseil): Shot | undefined => {
  const shots = moduleBySlug(c.module)?.shots;
  return shots && [shots.desktop, ...shots.extra].find((s) => s.src === `/site/${c.capture}-d.webp`);
};
export const conseilPath = (slug: string) => `/decouvrir/conseils/${slug}`;
export const CONSEILS_HOME = "/decouvrir/conseils";

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

/** « 21 décembre 2026 », la date de relecture des sources. */
export const dayFr = (iso: string) => {
  const [y, mo, d] = iso.split("-").map(Number);
  return `${d === 1 ? "1er" : d} ${MONTHS[(mo ?? 1) - 1]} ${y}`;
};
