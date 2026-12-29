/**
 * Règles de sécurité et de prévention demandées à IA.LTAIR (audit 360°, chantier 06, tour 92, C06-238 à C06-240) : « tous les
 * combien vérifier les extincteurs ? », « faut-il un défibrillateur ? », « qui paie les chaussures de sécurité ? ». Avant,
 * elles donnaient le planning, la masse salariale ou « rien n'est noté ». Règles pures ; sources relues le 27/12/2026.
 */
import { TOPICS } from "@/lib/admin/registers";
import { controlesDemandes } from "./controles";
import { mots, type RegleDite } from "./regles-dites";
import { REGLES_CUISINE } from "./securite-regles-cuisine";
import { REGLES_LOCAUX, REGLES_PRIORITAIRES } from "./securite-regles-locaux";
import { REGLES_QUOTIDIENNES } from "./securite-regles-quotidien";
import { REGLES_REGISTRE } from "./securite-regles-registre";
import { REGLES_SALLE } from "./securite-regles-salle";
import { REGLES_SUITE } from "./securite-regles-suite";
import { REGLES_TRAVAIL } from "./securite-regles-travail";
import type { Definition } from "./savoir";

const REGISTRE = { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" };
const PETIT_ERP = {
  label: "Préfecture de la Drôme, sécurité incendie des petits établissements",
  url: "https://www.drome.gouv.fr/contenu/telechargement/19275/127323/file/guide_sur_la_securite_incendie_dans_les_erp_de_5eme_categorie_sans_locaux_a_sommeil.pdf",
};
const ACCIDENT_EMPLOYEUR = {
  label: "Entreprendre.Service-Public, accident du travail",
  url: "https://entreprendre.service-public.gouv.fr/vosdroits/F39640",
};
const BENINS = {
  label: "INRS, registre des accidents du travail bénins",
  url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-registre-accidents-travail-benins.html",
};
const DUERP = {
  source: {
    label: "Entreprendre.Service-Public, DUERP",
    url: "https://entreprendre.service-public.gouv.fr/vosdroits/F35360",
  },
  page: { href: "/rh/duerp", label: "Voir le DUERP" },
};
const EST_DUERP = mots("duerp|documents? uniques?");
/** « Faut-il… », « est-ce obligatoire ? » : la règle, et non ce qui est noté dans le registre. */
const REGLE = mots(
  "faut|obligatoires?|obligation|oblige\\w*|besoin d(?:e|un)?|(?:dois|doit) (?:je |on |t on )?(?:avoir|mettre|installer|tenir)|necessaires?",
);
const CHIFFRE = mots(
  "combien (?:de |d )?(?:couterait|coute|coutent|prix)|combien ca coute|prix|tarifs?|devis|factures?",
);

const URGENCES = {
  label: "Service-Public, numéros d'urgence",
  url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F33954",
};
const GRAVE =
  "feu|flammes?|incendies?|fumees?|accidents?(?! (?:du|de) (?:travail|trajet))|malaises?|agressions?|agresse\\w*|bagarres?|intoxications?|empoisonnements?|blessures?|blesse\\w*|coupures?|se coupe|s est coupee?|saigne\\w*|inconscien\\w*|respire (?:plus|pas)|s etouffe|infarctus|explosions?|noyades?|electrocution";

const REGLES: readonly RegleDite[] = [
  // « Qui appeler en cas de feu ? » n'était pas compris, ou renvoyait vers les fiches de l'équipe (C06-279).
  {
    si: [
      new RegExp(
        `(?<= |^)(?:qui|quels? numeros?|numeros?|telephone)(?: \\w+){0,3}(?: (?:appeler|appelle|appelons|contacter|joindre|prevenir|faire))?(?: \\w+){0,3} (?:en cas d(?:e|u)?|pour|si|quand|contre)(?: \\w+){0,3} (?:${GRAVE})(?= |$)|(?<= |^)(?:appeler|appelle|faire) (?:le )?(?:15|17|18|112|114) ou (?:le )?(?:15|17|18|112|114)(?= |$)|(?<= |^)c est (?:quoi )?le (?:15|17|18|112|114) (?:ou|et) le (?:15|17|18|112|114)(?= |$)`,
      ),
    ],
    sauf: mots(
      "combien|factures?|assurances?|assureurs?|planning|remplac\\w*|gaz|brul\\w*|courant|electricite|internet",
    ),
    dit: {
      titre: "Qui appeler en urgence",
      texte:
        "18 : les pompiers, pour un feu, un accident ou une personne coincée. 15 : le SAMU, pour un malaise, une blessure grave ou une intoxication. 17 : la police ou la gendarmerie, pour une agression ou un vol. En cas de doute, le 112 vous dirige vers le bon service. Par SMS, le 114, si vous ne pouvez pas parler ou entendre. Dites l'adresse exacte, ce qui se passe et le nombre de blessés, et ne raccrochez pas le premier.",
      source: URGENCES,
      page: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
    },
  },
  {
    si: [
      mots(
        "(?:comment|mode d emploi|notice) (?:\\w+ ){0,5}extincteurs?|(?:utiliser|se servir|servir|percuter|declencher) (?:\\w+ ){0,3}extincteurs?",
      ),
    ],
    sauf: mots(
      "combien|ajout\\w*|not\\w*|enregistr\\w*|verifi\\w*|control\\w*|choisir|acheter|recharg\\w*|formation|former|exercices?|remplac\\w*|factures?|supprim\\w*",
    ),
    dit: {
      titre: "Se servir d'un extincteur",
      texte:
        "Faites d'abord donner l'alerte : 18 ou 112. Vérifiez que l'extincteur convient au feu : pour l'huile et la friteuse, il faut la classe F, jamais d'eau. Retirez la goupille, puis percutez si le modèle le demande, sans vous pencher au-dessus. Approchez baissé, de profil, dos à la sortie, et visez la base des flammes. Si le feu grandit ou si la fumée gagne, partez en fermant la porte. Après usage, même court, faites-le recharger.",
      source: {
        label: "INRS, les extincteurs d'incendie (ED 6054)",
        url: "https://www.inrs.fr/dms/inrs/CataloguePapier/ED/TI-ED-6054/ed6054.pdf",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots(
        "(?:points?|lieu|endroit) (?:de )?rassemblement|ou (?:\\w+ ){0,3}(?:se rassembl\\w*|se retrouve\\w*) (?:\\w+ ){0,4}(?:evacuation|feu|incendie|alarme)",
      ),
    ],
    dit: {
      titre: "Le point de rassemblement",
      texte:
        "C'est l'endroit, dehors, où tout le monde se retrouve après une évacuation, pour compter les personnes. Il est écrit sur l'affiche des consignes d'incendie de votre restaurant. S'il manque, choisissez un endroit loin de la façade et du passage des pompiers, écrivez-le sur l'affiche et dites-le à l'équipe.",
      page: { href: "/administratif/affichage", label: "Ouvrir l'affichage" },
    },
  },
  // Écrit sur l'affiche des consignes et repris au registre (C06-282). Personne n'est nommé ici : la page le dit.
  {
    si: [
      mots(
        "qui (?:\\w+ ){0,5}evacu\\w*|(?:evacuer|evacuation|sortir) (?:\\w+ ){0,4}(?:fauteuils?|handicap\\w*|mobilite reduite|pmr)",
      ),
    ],
    sauf: mots("exercices?|participe\\w*|combien|eaux?|graisses?"),
    dit: {
      titre: "Qui fait quoi pendant une évacuation",
      texte:
        "C'est à vous de le décider avant : une personne dirige l'évacuation, une autre appelle les pompiers, une autre encore utilise les extincteurs si elle ne prend pas de risque, et quelqu'un accompagne chaque client ou collègue handicapé. Ces réponses s'écrivent sur l'affiche des consignes d'incendie. La carte « En cas d'incendie » du registre de sécurité montre ce qui est rempli et ce qui manque.",
      source: {
        label: "Code du travail, art. R4227-38",
        url: "https://code.travail.gouv.fr/code-du-travail/r4227-38",
      },
      page: REGISTRE,
    },
  },
  // Cloison, cuisine refaite : le registre de sécurité les demande (C06-281).
  {
    si: [
      mots(
        "(?:not\\w*|ecri\\w*|inscri\\w*|declar\\w*|enregistr\\w*|ajout\\w*) (?:\\w+ ){0,3}travaux|(?:que |quoi |qu est ce que |ce que )(?:\\w+ ){0,5}(?:contenir|contient|mettre) (?:\\w+ ){0,2}registre de securite",
      ),
    ],
    sauf: mots("factures?|combien|budget|amorti\\w*"),
    dit: {
      titre: "Ce que contient le registre de sécurité",
      texte:
        "Les consignes d'incendie et les personnes qui les appliquent, les moyens de secours, les contrôles avec leurs observations, les exercices d'évacuation et les travaux d'aménagement. Pour des travaux, ouvrez le registre et touchez « Noter des travaux » : la nature, la date, l'entreprise, et l'architecte ou le technicien s'il y en avait un. Tout sort dans le registre en PDF.",
      page: REGISTRE,
    },
  },
  // « En cas de coupure » parlait des coupures d'un temps partiel (C06-280).
  {
    si: [mots("(?:que|quoi) faire (?:\\w+ ){0,2}(?:en cas de|si|pour une) coupures?")],
    sauf: mots("courant|electricite|electrique|eau|gaz|internet|wifi|planning|horaires?|temps partiel|entre deux"),
    dit: {
      titre: "En cas de coupure",
      texte:
        "Quelqu'un s'est coupé : si le sang coule beaucoup, appuyez avec un linge propre et appelez le 15 ou le 112. Sinon, lavez à l'eau et au savon, couvrez d'un pansement, puis d'un gant en cuisine, et notez l'accident. Pour une coupure de courant, d'eau ou de gaz, écrivez-moi laquelle : la consigne n'est pas la même.",
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("rapports?|attestations?|certificats?"),
      mots("extincteurs?|hottes?|ramonages?|gaz|electricite|electriques?|alarmes?|desenfumage"),
      mots("ou|trouver|retrouver|ranger|range|deposer"),
    ],
    sauf: mots("combien|factures?"),
    dit: {
      titre: "Les rapports de contrôle",
      texte:
        "Ils se rangent dans Documents. Déposez le PDF remis par la société : ALTAIR y lit la date du contrôle, la prochaine visite, et remplit la ligne du registre de sécurité. Pour le montrer pendant un contrôle, ouvrez Documents et cherchez le nom du contrôle.",
      page: { href: "/administratif/documents", label: "Ouvrir les documents" },
    },
  },
  {
    si: [mots("desenfumage|trappes? (?:de )?(?:fumee|desenfumage)"), mots("c est quoi|qu est ce|definition|sert")],
    dit: {
      titre: "Le désenfumage",
      texte:
        "C'est ce qui évacue la fumée pendant un incendie : une trappe ou une fenêtre en hauteur, avec sa commande, pour que les personnes voient la sortie et respirent. Tous les restaurants n'en ont pas. Si vous en avez un, ne bloquez jamais la commande, et notez son contrôle dans le registre de sécurité.",
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("pas (?:encore )?(?:eu|recu)|manque\\w*|sans"),
      mots("chaussures? (?:de )?securite|epi|equipements? de protection|gants?"),
      mots("qui|quels? (?:salaries?|employes?)|salaries?|employes?"),
    ],
    sauf: mots("livr\\w*|commande\\w*|fournisseurs?|stock"),
    dit: {
      titre: "Qui n'a pas reçu ses protections",
      texte:
        "Le registre garde les remises déjà notées, avec la personne et la date. Il ne sait pas qui devrait en recevoir : comparez la liste avec votre équipe, puis notez chaque remise. Les noms ne sont pas écrits ici.",
      page: { href: "/administratif/securite#equipements", label: "Voir les remises" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("pompiers|commission de securite|securite incendie"), mots("papiers?|documents?|dossiers?")],
    sauf: mots("combien|numero|appeler|telephone"),
    dit: {
      titre: "Les papiers de la sécurité incendie",
      texte:
        "Préparez le registre de sécurité, les derniers rapports de contrôle (extincteurs, électricité, gaz, hotte, alarme), les exercices d'évacuation notés et le plan affiché. La page Contrôles réunit ces papiers et dit ce qui manque.",
      page: { href: "/administratif/controles", label: "Préparer un contrôle" },
      certitude: "partielle",
    },
  },
  {
    si: [mots("defibrillateurs?|dae"), REGLE],
    sauf: CHIFFRE,
    dit: {
      titre: "Un défibrillateur au restaurant",
      texte:
        "Pas dans la plupart des petits restaurants. L'obligation vise les établissements recevant du public des catégories 1 à 4, et en 5e catégorie certains lieux seulement, comme les hôtels-restaurants d'altitude. Votre catégorie est écrite dans votre dossier de sécurité, ou demandez-la à la mairie. Si vous en avez un, son entretien est obligatoire et il se déclare sur Géo'DAE. Source : ministère de la Santé.",
      source: {
        label: "Ministère de la Santé, défibrillateurs",
        url: "https://sante.gouv.fr/les-defibrillateurs-automatises-externes-dae",
      },
      page: REGISTRE,
    },
  },
  {
    si: [mots("alarmes?(?: incendie)?"), REGLE],
    sauf: mots("vol|intrusion|telesurveillance|test\\w*|combien|prix|devis|factures?"),
    dit: {
      titre: "L'alarme incendie",
      texte:
        "Oui, même dans un petit restaurant : au minimum une alarme de type 4, c'est-à-dire un signal que tout le monde entend. Il faut aussi un téléphone pour appeler les pompiers et des consignes affichées. Un établissement plus grand peut devoir plus : la commission de sécurité ou votre installateur vous le dit.",
      source: PETIT_ERP,
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("trousses? (?:de |a )?(?:premiers )?(?:secours|pharmacie)|armoire a pharmacie"),
      mots("contien\\w*|contenu|contenir|dedans|mettre|composition|compos\\w*|faut|obligatoires?|medicaments?"),
    ],
    sauf: mots("combien|prix|ou (?:est|trouver)|quand"),
    dit: {
      titre: "La trousse de secours",
      texte:
        "Aucune liste officielle n'existe : c'est le médecin du travail qui fixe le contenu, selon vos risques. En cuisine, parlez-lui surtout des coupures et des brûlures. N'y mettez pas de médicaments sans son accord écrit. Signalez-la par un pictogramme blanc sur fond vert, et notez dans le registre la date de péremption la plus proche. Source : INRS.",
      source: {
        label: "INRS, matériel de premiers secours",
        url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-materiel-premiers-secours.html",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("secouristes?|sst"),
      mots(
        "combien (?:de |d )?(?:secouristes?|sst|personnes?|salaries?|temps)|faut|dois|doit|besoin|obligatoires?|oblige\\w*|validite|valables?|duree",
      ),
    ],
    sauf: mots("prix|coute\\w*|tarifs?|(?:j ai|on a|avons nous|ai je|a t on)|qui (?:doit|doivent) (?:re\\w+)"),
    dit: {
      titre: "Les secouristes",
      texte:
        "Le Code du travail ne fixe pas de nombre pour un restaurant : il impose un secouriste dans chaque atelier où l'on fait des travaux dangereux. En pratique, une personne formée à chaque service est une bonne règle, et il en faut une en permanence pour tenir un registre des accidents bénins. La formation dure 14 heures, le certificat vaut 24 mois, puis un rappel de 7 heures le prolonge. Source : INRS.",
      source: {
        label: "INRS, organisation des secours",
        url: "https://www.inrs.fr/demarche/organisation-secours/accident-malaise.html",
      },
      page: { href: "/administratif/securite#formations", label: "Voir les formations à la sécurité" },
    },
  },
  {
    si: [
      mots(
        "combien de (?:personnes?|clients?|gens) peu\\w* (?:\\w+ )?(?:entrer|rentrer|tenir|accueillir|contenir|recevoir)|erp|(?:5e|5eme|cinquieme|4e|4eme) categorie|combien de (?:personnes?|clients?|gens) (?:max\\w*|au max\\w*|au plus|(?:\\w+ ){0,4}(?:droit|maximum|autorisee?s?|accueillir)|(?:\\w+ ){0,5}max\\w*)|(?:capacite|effectif|jauge) (?:\\w+ ){0,3}(?:maxim\\w*|accueil|autorisee?|public)",
      ),
    ],
    sauf: mots("logiciel|ventes?|servi\\w*|reserv\\w*|hier|semaine|mois|dernier\\w*|reunion|equipe|salaries|par table"),
    dit: {
      titre: "Combien de personnes dans le restaurant",
      texte:
        "Un restaurant est un établissement recevant du public (ERP) de type N. Pour la salle, on compte une personne par mètre carré : 50 m² font 50 personnes. Jusqu'à 200 personnes en tout, dont 100 au plus en sous-sol, il est en 5e catégorie, avec des règles allégées. Le nombre exact dépend aussi de vos sorties : c'est celui écrit dans votre dossier de sécurité qui compte.",
      source: PETIT_ERP,
      page: REGISTRE,
      certitude: "partielle",
    },
  },
  {
    si: [
      mots("commission de securite"),
      mots("petits?|5e|5eme|cinquieme|obligatoires?|faut|tous les combien|frequence|passe(?:r|nt)?|vient|viennent"),
    ],
    sauf: mots("dernier\\w*|prochaine?|combien coute"),
    dit: {
      titre: "La commission de sécurité",
      texte:
        "Un petit restaurant, de 5e catégorie et sans chambres, n'a pas de visite d'ouverture ni de visite régulière. Le maire peut quand même en demander une. Dans les catégories 1 à 4, elle passe à l'ouverture puis régulièrement : la mairie vous donne le rythme. Dans tous les cas, gardez à jour vos vérifications et votre registre.",
      source: PETIT_ERP,
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("affich\\w*|affiches?|panneaux?"),
      mots("securite|incendie|secours|evacuation|prevention"),
      mots("obligatoires?|quelles?|quels?|faut|doit|dois"),
    ],
    sauf: mots("prix|combien|allergenes?|alcool"),
    dit: {
      titre: "Les affichages de sécurité",
      texte:
        "Pour toute entreprise : l'inspection du travail, le médecin du travail et les secours avec leurs numéros, les consignes en cas d'incendie avec le nom des responsables, l'interdiction de fumer et de vapoter, et l'endroit où consulter le document unique. ALTAIR les prépare avec vos informations.",
      source: {
        label: "Code du travail numérique, obligations d'affichage",
        url: "https://code.travail.gouv.fr/fiche-service-public/quelles-sont-les-obligations-daffichage-dans-une-entreprise",
      },
      page: { href: "/administratif/affichage", label: "Ouvrir les affichages" },
    },
  },
  {
    si: [
      mots(
        "chaussures? (?:de )?(?:securite|cuisine|antiderapantes?)|epi|gants? (?:anti ?coupures?|thermiques?)|equipements? de protection",
      ),
      mots(
        "faut|quelles?|quels?|obligatoires?|oblige\\w*|qui (?:les |la |l |le |me les |nous les )?(?:paie|paye|achete|fournit|rembourse|doit)|a la charge|payer|fournir|gratuit\\w*|rembours\\w*",
      ),
    ],
    sauf: mots("refuse\\w*|combien|prix"),
    dit: {
      titre: "Chaussures de sécurité et protections",
      texte:
        "C'est à l'employeur de les fournir gratuitement, de les garder en bon état et de les remplacer. Aucune liste n'est imposée pour une cuisine : c'est votre document unique qui dit ce qu'il faut à chaque poste, par exemple des chaussures antidérapantes contre les chutes et un gant anti-coupure à la trancheuse. Notez chaque remise et faites-la signer. Source : INRS.",
      source: { label: "INRS, protection individuelle", url: "https://www.inrs.fr/demarche/protection-individuelle" },
      page: { href: "/administratif/securite#equipements", label: "Noter une remise" },
    },
  },
  {
    // Dit par la personne qui les porte : « mes chaussures sont usées », « j'ai reçu quels équipements ? » (C06-369).
    si: [
      /^(?:je (?:veux|voudrais)|j ai besoin|il me faut|j ai pas|je n ai pas|mes|j ai (?:recu|eu) quels?|quels?) /,
      mots(
        "gants? (?:de )?(?:anti ?coupures?|thermiques?)|chaussures|equipements? de protection|epi|(?:recu|eu) quels? equipements?|quels? equipements? j ai (?:recu|eu)",
      ),
      mots(
        "je (?:veux|voudrais)|besoin|il me faut|j ai pas|n ai pas|usee?s?|trouee?s?|abimee?s?|glissent|cassee?s?|trop (?:petit|grand)\\w*|(?:recu|eu) quels?|j ai (?:recu|eu)",
      ),
    ],
    sauf: mots(
      "commander|acheter|vendre|combien|prix|fournisseurs?|pannes?|frigos?|fours?|numero|salariee?s?|entretien|garantie",
    ),
    dit: {
      titre: "Vos équipements de protection",
      texte:
        "L'employeur les fournit gratuitement et les remplace quand ils sont usés. Demandez-les à la direction avant de refaire une tâche qui coupe, brûle ou glisse. Chaque remise se note au registre de sécurité : c'est là que la direction voit ce que vous avez déjà reçu. Source : INRS.",
      source: { label: "INRS, protection individuelle", url: "https://www.inrs.fr/demarche/protection-individuelle" },
      page: { href: "/administratif/securite#equipements", label: "Noter une remise" },
    },
  },
  {
    si: [
      /^(?:quels? sont )?(?:les |quels? )?(?:risques?|dangers?) (?:(?:de|a|sur|pour) mon (?:poste|travail|metier)|(?:au|de) (?:mon )?poste)$|^ou (?:puis je |je peux |est ce que je peux )?(?:lire|voir|consulter|trouver) (?:le )?(?:document unique|duerp)$/,
    ],
    dit: {
      titre: "Les risques de votre poste",
      texte:
        "Ils sont écrits dans le document unique (DUERP) de votre restaurant, avec ce qui est prévu pour vous protéger. Chaque salarié a le droit de le lire. Dans Mon espace, page Documents, touchez « Risques au travail » : c'est la dernière version publiée. La ligne n'y est pas ? Demandez le document à la direction.",
      page: { href: "/mon-planning/documents", label: "Ouvrir mes documents" },
    },
  },
  {
    si: [mots("harcel\\w*")],
    sauf: mots("combien|clients?|fournisseurs?|telephoni\\w*|demarch\\w*|appels?|avis"),
    dit: {
      titre: "Un harcèlement signalé",
      texte:
        "Prenez-le au sérieux tout de suite. Écoutez la personne, notez les faits et les dates, et faites en sorte qu'elle ne travaille plus seule avec celle qu'elle met en cause. Vous devez faire une enquête, entendre chacun, et sanctionner si les faits sont établis. Ne sanctionnez jamais la personne qui a parlé. Le médecin du travail et l'inspection du travail peuvent vous aider, et un avocat avant toute sanction. En cas de danger, appelez le 17.",
      source: {
        label: "Service-Public, harcèlement moral",
        url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F2354?lang=fr",
      },
    },
  },
  {
    si: [
      mots(
        "produits? (?:dangereux|chimiques?|toxiques?|d entretien|menagers?|de nettoyage|nettoyants?)|fiches? (?:de |des )?(?:donnees de |donnees )?securite (?:\\w+ ){0,2}produits?|decapants?|javel|detartrants?|degraissants?",
      ),
      mots("rang\\w*|stock(?:er|age)|fiches? (?:de |des )?(?:donnees de |donnees )?securite|fds|etiquet\\w*"),
    ],
    sauf: mots("combien|commande\\w*|prix|inventaire|factures?|avale\\w*|respir\\w*|melang\\w*"),
    dit: {
      titre: "Ranger les produits dangereux",
      texte:
        "Loin des aliments, dans un placard ou un local aéré et fermé. Gardez-les dans leur emballage d'origine avec l'étiquette, jamais dans une bouteille alimentaire. Séparez ceux qui réagissent ensemble, surtout la javel et les détartrants. Le fournisseur doit vous donner la fiche de données de sécurité de chaque produit : demandez-la lui et déposez-la dans vos documents. Source : INRS.",
      source: {
        label: "INRS, stockage des produits chimiques",
        url: "https://www.inrs.fr/risques/chimiques/stockage-produits-chimiques.html",
      },
      page: { href: "/administratif/documents", label: "Déposer une fiche" },
    },
  },
  {
    si: [
      mots(
        "accidents? de trajet|accidents? (?:\\w+ ){0,3}(?:en (?:venant|rentrant|allant|partant)|sur (?:le|la) (?:trajet|route|chemin))|(?:renversee?|tombee?|percutee?) (?:\\w+ ){0,3}en (?:venant|rentrant)",
      ),
    ],
    // « Je garde son salaire ? » : la règle de paie répond (CA15-173).
    sauf: mots("combien|liste|livreurs?|livraison|chiffres?|salaires?|pay\\w*|maintien|indemni\\w*"),
    dit: {
      titre: "Un accident de trajet",
      texte:
        "Si c'est grave, appelez d'abord le 15. Entre la maison et le travail, ou le lieu habituel du repas, c'est un accident de trajet. Vous faites les mêmes démarches que pour un accident du travail : déclaration dans les 48 heures sur net-entreprises.fr, hors dimanches et jours fériés, et feuille d'accident remise au salarié. Il n'augmente pas votre taux de cotisation accidents du travail.",
      source: ACCIDENT_EMPLOYEUR,
      page: REGISTRE,
    },
  },
  {
    si: [mots("accidents?|blessee?s?"), mots("interimaires?|interim")],
    sauf: mots("combien|vient de|est tombee?|saigne\\w*"),
    dit: {
      titre: "Un intérimaire blessé",
      texte:
        "Soignez d'abord : 15, 18 ou 112 si c'est grave. Ensuite, prévenez l'agence d'intérim dans les 24 heures avec le formulaire d'information préalable, et envoyez-le aussi à l'inspection du travail et au service prévention de la Carsat. C'est l'agence qui déclare l'accident à l'Assurance Maladie, dans les 48 heures.",
      source: {
        label: "INRS, sécurité des intérimaires",
        url: "https://www.inrs.fr/publications/juridique/focus-juridiques/focus-retour-interim.html",
      },
      page: REGISTRE,
    },
  },
  {
    si: [
      mots("accidents?"),
      mots(
        "qui (?:le |la |l )?(?:paie|paye|indemnise)|attestations? de salaire|(?:est il|sera t il|reste t il) payee?",
      ),
    ],
    sauf: mots("combien|quand a"),
    dit: {
      titre: "L'arrêt après un accident du travail",
      texte:
        "L'Assurance Maladie verse des indemnités journalières, et l'employeur complète sous conditions. Elle les calcule avec l'attestation de salaire que vous devez envoyer : votre logiciel de paie la transmet souvent avec la DSN, demandez-le à votre cabinet de paie. Pendant l'arrêt, le salarié est protégé du licenciement, sauf faute grave ou motif sans lien avec l'accident.",
      source: ACCIDENT_EMPLOYEUR,
    },
  },
  {
    si: [
      mots("accidents?"),
      mots(
        "oublie\\w*|en retard|trop tard|pas (?:encore )?declaree?|delai depasse|(?:que |qu est ce que )?(?:je |on )?risque\\w*|amende",
      ),
      mots("declar\\w*"),
    ],
    sauf: mots("combien d accidents?|quels?|liste"),
    dit: {
      titre: "Un accident pas encore déclaré",
      texte:
        "Déclarez-le tout de suite sur net-entreprises.fr, même hors délai. Le délai est de 48 heures, hors dimanches et jours fériés. Une déclaration tardive ou absente peut coûter jusqu'à 750 € à une personne et 3 750 € à une société, et le salarié peut déclarer lui-même l'accident pendant deux ans. Remettez-lui aussi sa feuille d'accident.",
      source: ACCIDENT_EMPLOYEUR,
      page: REGISTRE,
    },
  },
  {
    si: [
      mots(
        "accidents? benins?|(?:petites?|legeres?) (?:coupures?|brulures?|blessures?|plaies?|chutes?)|petits? (?:accidents?|bobos?)",
      ),
      mots("not(?:e|er|ent)|ecrire|inscri\\w*|declar\\w*|faut|obligatoires?|ou|regist\\w*|quand"),
    ],
    sauf: mots("combien|imprim\\w*|soign\\w*|temps partiel|planning"),
    dit: {
      titre: "Une petite blessure",
      texte:
        "Notez-la toujours, même sans arrêt. Le registre des accidents bénins est facultatif, mais sans lui tout accident, même petit, doit être déclaré. Pour le tenir, il faut une personne formée présente en permanence, comme un secouriste, un poste de secours, et avoir prévenu la Carsat. Vous y inscrivez l'accident dans les 48 heures. Si le salarié voit ensuite un médecin, faites la déclaration normale. Source : INRS.",
      source: BENINS,
      page: { href: "/administratif/securite#accidents", label: "Ouvrir les accidents bénins" },
    },
  },
  {
    si: [
      EST_DUERP,
      mots(
        "risqu(?:e|ons|ent|es) (?:t on |je |on )?(?:sans|si|a ne pas)|que risque\\w*|amendes?|sanctions?|penalites?",
      ),
    ],
    dit: {
      titre: "Sans document unique",
      texte:
        "Une amende jusqu'à 1 500 € pour une personne et 7 500 € pour une société, doublée en cas de récidive. À défaut, l'administration peut avertir ou demander jusqu'à 4 000 € par salarié concerné. Après un accident, son absence pèse aussi contre vous. ALTAIR vous propose un modèle pour un restaurant : commencez par les risques les plus graves.",
      ...DUERP,
    },
  },
  {
    si: [
      EST_DUERP,
      mots("envoy\\w*|transmet\\w*|transmission|donner|communiqu\\w*"),
      mots("medecine?|sante au travail|inspect\\w*|ou|a qui|faut|doit|dois"),
    ],
    dit: {
      titre: "Envoyer le document unique",
      texte:
        "Il se transmet à votre service de santé au travail à chaque mise à jour, même pour une petite équipe (code du travail, article L4121-3-1). Il doit aussi pouvoir être montré à l'inspection du travail. La page du DUERP donne un PDF prêt à envoyer.",
      page: DUERP.page,
      source: {
        label: "Code du travail, article L4121-3-1",
        url: "https://code.travail.gouv.fr/code-du-travail/l4121-3-1",
      },
    },
  },
  {
    si: [
      EST_DUERP,
      mots(
        "qui (?:doit|fait|ecrit|redige|s occupe|est responsable)|comment (?:\\w+ ){0,2}(?:faire|remplir|ecrire|rediger|commencer|creer|etablir)",
      ),
    ],
    dit: {
      titre: "Faire le document unique",
      texte:
        "C'est l'employeur qui en est responsable, et l'équipe aide à le remplir. Prenez chaque lieu de travail, cuisine, salle, plonge, réserve : écrivez les dangers, notez leur gravité et leur fréquence, puis ce que vous faites pour les réduire. ALTAIR propose un modèle pour un restaurant : gardez ce qui vous concerne, complétez, puis publiez la version.",
      ...DUERP,
    },
  },
];

const FREQUENCE =
  /(?<= |^)(?:tous les combien|toutes les combien|(?:a |quelle |la )*(?:frequence|periodicite)|combien de fois (?:par an|dans l annee|faut il)|combien de fois$|combien d(?= exercices? (?:d evacuation|incendie)(?: par an| faut il|$))|tous les (?:ans|mois|\d+ (?:ans|mois))|chaque annee|par an)(?= |$)/;
/** « Un contrat d'entretien pour la hotte, c'est obligatoire ? » : le contrôle est attendu, avec ou sans contrat (C06-248). */
const OBLIGATION = mots("(?:est ce |c est |est il |est elle )?obligatoires?|obligation");
const ATTENDUS = ["controle:hotte", "controle:extincteurs", "controle:gaz", "controle:electricite"];
const NETTOYER = mots("nettoy\\w*|laver|filtres?");

/** « Tous les combien vérifier les extincteurs ? » : le rythme suivi par le registre, avec sa source. */
function frequence(texte: string): Definition | null {
  const demandee = FREQUENCE.test(texte);
  if ((!demandee && !OBLIGATION.test(texte)) || NETTOYER.test(texte)) return null;
  const cles = controlesDemandes(
    texte
      .replace(demandee ? FREQUENCE : OBLIGATION, " ")
      .replace(/ +/g, " ")
      .trim(),
  );
  if (cles?.length !== 1 || (!demandee && !ATTENDUS.includes(cles[0]!))) return null;
  const [genre, code] = cles[0]!.split(":") as ["controle" | "exercice_incendie", string];
  const t = TOPICS[genre].find((x) => x.code === code);
  if (!t) return null;
  return {
    titre: t.label,
    texte: t.months
      ? `${demandee ? "" : "Le contrôle est attendu dans un restaurant, avec ou sans contrat d'entretien. "}Tous les ${t.months} mois : c'est le rythme que suit votre registre de sécurité. Votre contrat, votre assureur ou la mairie peuvent demander plus souvent. Notez chaque contrôle dans le registre : ALTAIR vous prévient avant le suivant. Source : ${t.source}.`
      : `Aucun délai unique n'est fixé. ${t.source}. Notez la prochaine date dans le registre de sécurité : ALTAIR vous prévient avant.`,
    page: REGISTRE,
    certitude: "partielle",
  };
}

/** La règle de sécurité demandée, ou rien. Texte déjà normalisé. */
export function regleSecurite(texte: string): Definition | null {
  return (
    frequence(texte) ??
    [
      ...REGLES_PRIORITAIRES,
      ...REGLES_CUISINE,
      ...REGLES_SALLE,
      ...REGLES,
      ...REGLES_SUITE,
      ...REGLES_TRAVAIL,
      ...REGLES_LOCAUX,
      ...REGLES_QUOTIDIENNES,
      ...REGLES_REGISTRE,
    ].find((u) => u.si.every((re) => re.test(texte)) && !u.sauf?.test(texte))?.dit ??
    null
  );
}
