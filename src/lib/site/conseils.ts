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
import type { ModuleSlug } from "./catalog";
import { frDeep } from "./typo";

export interface ConseilSource {
  label: string;
  url?: string;
}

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
    metaTitle: "Traçabilité en restaurant : quoi garder, combien",
    metaDescription:
      "Étiquettes, bons de livraison, numéros de lot : ce que la traçabilité demande à un restaurant, combien de temps garder chaque preuve, et sans classeur.",
    h1: "Traçabilité : garder la bonne preuve, le bon temps.",
    lead: "En cas d'alerte sur un produit, vous devez pouvoir dire d'où il vient et quand vous l'avez reçu. Voici ce qu'il faut garder, et pendant combien de temps.",
    altair:
      "Dans ALTAIR, une photo de l'étiquette suffit : le lot, la date limite et le fournisseur sont retrouvés en quelques secondes, rangés avec la réception.",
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
          "Repos quotidien : 11 heures consécutives au moins entre deux journées (article L3131-1 du Code du travail), 12 heures pour les moins de 18 ans.",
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
    checkedOn: "2026-12-21",
  },
  {
    slug: "faire-planning-restaurant",
    label: "Faire le planning d'un restaurant",
    module: "rh-planning",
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
]);

export const conseilBySlug = (slug: string) => CONSEILS.find((c) => c.slug === slug);
export const conseilPath = (slug: string) => `/decouvrir/conseils/${slug}`;
export const CONSEILS_HOME = "/decouvrir/conseils";
