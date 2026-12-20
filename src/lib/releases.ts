/**
 * Notes de version destinées à l'utilisateur (page « Nouveautés »).
 * Une entrée par version, la plus récente en premier, en langage simple.
 * Le test `tests/unit/releases.test.ts` échoue si la version de package.json
 * n'a pas d'entrée ici ou dans CHANGELOG.md : chaque mise à jour publiée
 * apparaît donc automatiquement sur la page.
 */
export type ReleaseNote = {
  version: string;
  /** Date de mise en ligne, AAAA-MM-JJ. */
  date: string;
  title: string;
  /** Ce qui change concrètement pour l'utilisateur. */
  highlights: { text: string; href?: string }[];
  fixes?: string[];
};

export const RELEASES = [
  {
    version: "0.644.0",
    date: "2026-12-20",
    title: "Navigo et transports, sans oubli",
    highlights: [
      {
        text: "RH › Navigo et transports : pour chaque salarié, son titre (Navigo mois, semaine, annuel, Liberté+, Imagine R, train, vélo), le justificatif, la part de l'employeur du mois et un statut clair : valide, à vérifier, manquant, expire bientôt, expiré, transmis ou à régulariser.",
        href: "/rh/transports",
      },
      {
        text: "Le calcul suit le Code du travail (vérifié le 20/12/2026) : au moins 50 %, un abonnement annuel réparti sur ses mois, un temps partiel de moins d'un mi-temps au prorata.",
      },
      {
        text: "« Relancer » demande le justificatif aux salariés concernés, une seule fois par mois ; le salarié le dépose depuis son téléphone (Mon planning › Documents › Navigo et transport).",
        href: "/mon-planning/transport",
      },
      {
        text: "Fin de mois : la colonne Transport reprend les titres validés (« Navigo mois 45,40 € ») et signale ce qui manque ou reste à vérifier avant l'envoi à la comptable.",
        href: "/rh/fin-de-mois",
      },
      {
        text: "Fin de mois : ALTAIR compare avec le mois précédent envoyé et signale un transport, une mutuelle ou une saisie qui disparaît, un salarié sans ligne et sans sortie, ou des heures très différentes.",
        href: "/rh/fin-de-mois",
      },
    ],
  },
  {
    version: "0.643.1",
    date: "2026-12-20",
    title: "Factures en attente, comme dans Pennylane",
    highlights: [
      {
        text: "À payer : « Mettre en attente » sort une facture du total à payer et de la trésorerie prévue, comme l'onglet « En attente » de Pennylane.",
        href: "/finance/a-payer",
      },
    ],
  },
  {
    version: "0.643.0",
    date: "2026-12-19",
    title: "Pointer même sans réseau",
    highlights: [
      {
        text: "Sur le téléphone, un pointage fait sans réseau est gardé puis envoyé tout seul, à valider par le responsable.",
      },
      { text: "ALTAIR mesure sa vitesse chez chacun pour repérer les écrans à accélérer, sans rien savoir de vous." },
      { text: "La prochaine version de l'appli iPhone fonctionnera hors ligne comme sur Android." },
    ],
  },
  {
    version: "0.642.0",
    date: "2026-12-19",
    title: "Écrans lourds plus légers",
    highlights: [
      {
        text: "Le planning de la semaine et le journal s'ouvrent plus vite, surtout sur téléphone.",
        href: "/planning",
      },
      { text: "Traçabilité : les photos d'étiquettes s'affichent en petit dans la liste, en grand au clic." },
      { text: "La comparaison des établissements s'affiche sept fois plus vite." },
    ],
  },
  {
    version: "0.641.0",
    date: "2026-12-19",
    title: "Mises en ligne sans coupure",
    highlights: [
      {
        text: "Pendant une mise à jour d'ALTAIR, les pages attendent quelques secondes au lieu d'afficher une erreur.",
      },
      { text: "L'export complet du compte et la feuille de présence du mois se préparent sans ralentir le reste." },
      {
        text: "Plusieurs bons de livraison photographiés en même temps sont lus l'un après l'autre, sans bloquer l'équipe.",
      },
    ],
  },
  {
    version: "0.640.0",
    date: "2026-12-19",
    title: "Plus rapide avec des années d'historique",
    highlights: [
      { text: "Bénéfice et Pré-bilan s'affichent deux fois plus vite.", href: "/finance/benefice" },
      { text: "Commander, l'accueil HACCP et les bandes d'heures restent rapides même avec 3 ans de données." },
      { text: "Aux heures de pointe, beaucoup moins d'attente quand tout le monde clique en même temps." },
    ],
  },
  {
    version: "0.639.1",
    date: "2026-12-19",
    title: "Cashpad dans Réglages › Connexions",
    highlights: [
      {
        text: "Réglages › Connexions a maintenant une ligne « Caisse Cashpad » : elle dit combien d'établissements sont reliés et mène à la page où l'on colle les accès Cashpad.",
        href: "/administration/connexions",
      },
    ],
  },
  {
    version: "0.639.0",
    date: "2026-12-19",
    title: "Marketing : vos dépenses de publicité sous les yeux",
    highlights: [
      {
        text: "Reliez votre publicité Meta en lecture seule : ce que vous avez dépensé ce mois, affichages et clics.",
        href: "/marketing-aujourdhui/publicite",
      },
      { text: "Fixez un budget du mois : ALTAIR vous prévient à 80 % et quand il est dépassé." },
      { text: "ALTAIR ne crée ni ne paie aucune publicité. Google Ads n'est pas encore relié." },
    ],
  },
  {
    version: "0.638.0",
    date: "2026-12-19",
    title: "Marketing : campagnes pour tout le groupe",
    highlights: [
      {
        text: "Écrivez une campagne une fois : chaque restaurant reçoit sa version à valider, avec son nom et sa ville.",
        href: "/marketing-aujourdhui/campagnes",
      },
      { text: "Suivez qui a validé et le budget prévu du groupe, au centime près." },
      { text: "Les avis Google restent lus à la minute, même quand beaucoup de restaurants sont reliés." },
    ],
  },
  {
    version: "0.637.0",
    date: "2026-12-19",
    title: "Marketing : programmez vos vidéos",
    highlights: [
      {
        text: "Programmez une vidéo : elle part en reel sur Instagram et en vidéo sur Facebook à l'heure choisie.",
        href: "/reseaux-sociaux",
      },
      { text: "ALTAIR vérifie la vidéo avant l'envoi et l'efface de ses serveurs deux jours après la publication." },
    ],
  },
  {
    version: "0.636.1",
    date: "2026-12-19",
    title: "Mon compte et Modules, plus simples",
    highlights: [
      {
        text: "Mon compte tient sur une colonne : votre nom et votre rôle en haut, puis Connexion, Mon établissement et Sur mon téléphone. E-mail et mot de passe s'ouvrent sur place, plus de cartes à moitié vides.",
        href: "/profil",
      },
      {
        text: "Mon compte mène aussi à tout ce qu'a votre établissement : restaurants, équipe et accès, modules ouverts, connexions, journal.",
      },
      {
        text: "Réglages › Modules : un groupe par module, avec sa couleur et une icône par réglage.",
        href: "/administration/modules",
      },
    ],
  },
  {
    version: "0.636.0",
    date: "2026-12-19",
    title: "Marketing : savoir d'où viennent vos clients",
    highlights: [
      {
        text: "Nouveaux liens « Réserver » suivis pour Facebook, vos actualités Google et vos e-mails : clics et réservations comptés à part.",
        href: "/reservations/horaires",
      },
      {
        text: "Sur Aujourd'hui et dans le rapport du mois : d'où viennent vos réservations (estimation).",
        href: "/marketing-aujourdhui",
      },
      { text: "Les liens vers TheFork, OpenTable ou Zenchef portent maintenant leur origine (paramètres UTM)." },
    ],
  },
  {
    version: "0.635.2",
    date: "2026-12-19",
    title: "Caisse Cashpad reliée à ALTAIR",
    highlights: [
      {
        text: "Nouvelle page Ventes › Caisse Cashpad : collez les accès que Cashpad vous donne pour chaque établissement (identifiant d'installation, e-mail, clé API). La clé est chiffrée.",
        href: "/ventes/caisse",
      },
      {
        text: "ALTAIR lit un vrai montant chez Cashpad et vous demande de choisir le même que dans votre caisse, une seule fois. Ensuite, chaque service clôturé arrive tout seul dans vos ventes, toutes les heures.",
      },
      {
        text: "Ces ventes alimentent sans rien saisir le planning (masse salariale en % du chiffre d'affaires), les stocks (consommation théorique par fiche technique), les serveurs et la Finance.",
      },
      {
        text: "La journée en cours s'affiche en direct : ventes TTC et HT, tickets, couverts, ticket moyen, couvert moyen et encaissements par moyen de paiement.",
      },
      {
        text: "Cashpad reste la caisse officielle : ALTAIR ne modifie jamais ses données. Un ticket déjà importé par fichier n'est jamais compté deux fois.",
      },
    ],
  },
  {
    version: "0.635.0",
    date: "2026-12-19",
    title: "Marketing : une seule saisie, des chiffres justes",
    highlights: [
      {
        text: "Horaires saisis une fois dans Référencement : ils partent sur Google et, si vous le cochez, sur votre page Facebook.",
        href: "/referencement",
      },
      {
        text: "Rapport du mois : avis, fiche Google, réseaux et clients sur une page, et par e-mail le 1er du mois si vous le demandez.",
        href: "/marketing-aujourdhui/rapport",
      },
      { text: "Avis par mois : ALTAIR dit si tous vos avis Google sont lus, donc si une baisse est réelle." },
      { text: "Le score de référencement tient compte de votre fiche Google ; un seul compteur de photos." },
    ],
  },
  {
    version: "0.634.10",
    date: "2026-12-19",
    title: "Finance : les mêmes chiffres que Pennylane",
    highlights: [
      {
        text: "« À payer » et la trésorerie ne comptent plus les factures déjà réglées hors Pennylane : le total suit celui de Pennylane.",
        href: "/finance/a-payer",
      },
      {
        text: "Les factures « à traiter » dans Pennylane sont signalées à part, sans fausse alerte de trésorerie.",
        href: "/finance/a-payer",
      },
      {
        text: "Opérations bancaires : seules celles qu'aucune facture ne couvre restent « à justifier », comme dans Pennylane.",
        href: "/banque/mouvements",
      },
    ],
  },
  {
    version: "0.634.9",
    date: "2026-12-19",
    title: "Les applications ALTAIR, plus simples à installer",
    highlights: [
      {
        text: "Aide › Applications montre les 5 applications avec leur icône, à quoi elles servent et leurs boutons App Store et Google Play. Sur ordinateur, un QR code par application : le téléphone qui le scanne ouvre directement sa boutique.",
        href: "/aide/applications",
      },
      {
        text: "Se connecter tient en deux encadrés : avec un compte (Planning, Marketing) ou en liant une tablette du restaurant par code (Pointeuse, HACCP, Commande).",
      },
    ],
  },
  {
    version: "0.634.8",
    date: "2026-12-19",
    title: "Réponses aux avis : tout corriger en un appui",
    highlights: [
      {
        text: "« Tout corriger sur Google » corrige toutes les réponses publiées avec @[Prénom] en une fois, en arrière-plan, avec l'avancement et l'heure de fin.",
        href: "/reputation/reponses",
      },
      { text: "La page Réponses aux avis garde le menu Marketing." },
    ],
  },
  {
    version: "0.634.6",
    date: "2026-12-19",
    title: "Réglages Achats : chaque établissement a les siens",
    highlights: [
      {
        text: "Achats › Réglages ne montre plus que le restaurant choisi. Le réglage commun à tous les établissements est réservé au gérant d'un groupe de plusieurs restaurants.",
        href: "/achats/reglages",
      },
    ],
  },
  {
    version: "0.634.2",
    date: "2026-12-19",
    title: "Connexions : tous les comptes au même endroit, plus simple",
    highlights: [
      {
        text: "Réglages › Connexions montre une ligne par compte (Google, Facebook et Instagram, Club des groupes, boîte Gmail, Pennylane) avec son état. Un clic ouvre le détail pour relier, choisir la fiche ou délier.",
        href: "/administration/connexions",
      },
      {
        text: "Le compte du Club des groupes se relie maintenant ici, établissement par établissement. La page Groupes affiche seulement s'il est relié.",
        href: "/groupes",
      },
    ],
  },
  {
    version: "0.634.0",
    date: "2026-12-19",
    title: "Marketing : une page Aujourd'hui",
    highlights: [
      {
        text: "Nouvelle page Aujourd'hui : avis à relire, note Google, vues de la fiche, prochaines publications et alertes, sur un seul écran.",
        href: "/marketing-aujourdhui",
      },
      { text: "L'application MARKETING s'ouvre sur cette page ; barre du bas Aujourd'hui, Avis, Instagram, Fichiers." },
      { text: "Connexions et réponses aux avis s'ouvrent maintenant dans l'application." },
      { text: "Boutons plus grands au téléphone sur les avis et le référencement." },
    ],
  },
  {
    version: "0.633.3",
    date: "2026-12-19",
    title: "Groupes du Club : pourquoi une fiche manque",
    highlights: [
      {
        text: "Quand la fiche PDF d'un groupe du Club manque, sa page dit pourquoi : fiche pas encore déposée par le Club, ou refusée, avec l'heure de la dernière lecture.",
        href: "/groupes",
      },
    ],
  },
  {
    version: "0.633.2",
    date: "2026-12-19",
    title: "Planning : dévalider un shift",
    highlights: [
      {
        text: "Dans la petite fenêtre d'un shift validé, nouveau bouton « Dévalider » : la validation est annulée et le planning reprend les heures pointées. C'est noté au journal.",
        href: "/planning",
      },
      { text: "Impossible sur un mois verrouillé ou clôturé : déverrouillez-le d'abord (RH › Fin de mois)." },
    ],
  },
  {
    version: "0.633.1",
    date: "2026-12-19",
    title: "Ma fiche Google : tout se modifie depuis ALTAIR",
    highlights: [
      {
        text: "Nom, adresse, catégories, statut, téléphones, horaires exceptionnels et services (Wi-Fi, terrasse, paiements…) se changent maintenant depuis Référencement, chacun avec son bouton.",
        href: "/referencement",
      },
      {
        text: "Avant de changer le nom, l'adresse, les catégories ou le statut, ALTAIR prévient que Google peut revérifier la fiche.",
      },
    ],
  },
  {
    version: "0.633.0",
    date: "2026-12-19",
    title: "Planning : trouver un remplaçant en un clic",
    highlights: [
      {
        text: "Dans la fenêtre d'un shift, « Trouver un remplaçant » propose les collègues libres, du plus simple au plus risqué, avec les alertes que le shift leur ajouterait. « Lui donner » et c'est fait.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.632.0",
    date: "2026-12-19",
    title: "Appli salarié : mes shifts dans l'agenda du téléphone",
    highlights: [
      {
        text: "Un lien sous la semaine ajoute vos shifts (semaine en cours et 4 suivantes) à l'agenda du téléphone, avec un rappel 1 h avant.",
        href: "/mon-planning",
      },
      {
        text: "Salarié prêté à un autre restaurant : il voit ce shift dans son planning et pointe à la borne de ce restaurant.",
      },
    ],
  },
  {
    version: "0.631.0",
    date: "2026-12-19",
    title: "Planning : plus d'alertes utiles, prêt entre restaurants",
    highlights: [
      {
        text: "Un salarié peut travailler dans un autre restaurant de la même société : il apparaît « (prêt) » dans la liste du planning.",
        href: "/planning",
      },
      {
        text: "Nouvelles alertes : temps partiel trop chargé, titre de travail plus valable, journée trop longue, demi-journée d'absence avec un shift.",
      },
      {
        text: "Fin de mois : extras proches de 60 jours dans le trimestre, et heures supplémentaires proches de 360 h dans l'année.",
        href: "/rh/fin-de-mois",
      },
      { text: "Registre du personnel : un salarié muté reste au registre de son ancien restaurant, sorti la veille." },
      { text: "La masse salariale d'un grand groupe s'affiche jusqu'à 30 fois plus vite." },
      { text: "Appli salarié : barre du bas plus lisible, onglet Pointer caché quand il ne sert pas." },
    ],
  },
  {
    version: "0.630.0",
    date: "2026-12-19",
    title: "RH : un mois envoyé ne bouge plus",
    highlights: [
      {
        text: "Nouveau bouton « Verrouiller le mois » dans RH › Fin de mois : plus aucune modification de shift, pointage, absence, contrat ou taux de charges dans ce mois.",
        href: "/rh/fin-de-mois",
      },
      { text: "Déverrouiller demande un motif, gardé au journal." },
      { text: "Une fiche salarié avec des heures validées ne peut plus être supprimée : sortez-le des effectifs." },
    ],
  },
  {
    version: "0.629.3",
    date: "2026-12-19",
    title: "Groupes du Club : la fiche complète",
    highlights: [
      {
        text: "Chaque groupe du Club affiche maintenant le menu, les infos, la TVA et la fiche PDF, lus sur la fiche du Club.",
        href: "/groupes",
      },
    ],
    fixes: [
      "La fiche PDF des groupes du Club n'était jamais téléchargée : le menu, les infos et la TVA restaient vides.",
    ],
  },
  {
    version: "0.629.2",
    date: "2026-12-19",
    title: "Coulisses : base de données allégée",
    highlights: [
      {
        text: "Cinq index en double et une table qui ne servait plus ont été retirés de la base. Rien ne change à l'écran.",
      },
    ],
  },
  {
    version: "0.629.1",
    date: "2026-12-19",
    title: "Ma fiche Google : une partie à la fois",
    highlights: [
      {
        text: "Description, téléphone, site web et horaires ont chacun leur bouton : seule la partie que vous enregistrez est envoyée à Google.",
        href: "/referencement",
      },
      { text: "Le formulaire ALTAIR (mots-clés, quartier) n'envoie plus rien à Google." },
    ],
  },
  {
    version: "0.629.0",
    date: "2026-12-19",
    title: "Le briefing du jour sur l'accueil",
    highlights: [
      {
        text: "En haut de l'accueil : l'équipe prévue ce midi et ce soir, et les livraisons attendues aujourd'hui.",
        href: "/",
      },
    ],
  },
  {
    version: "0.628.0",
    date: "2026-12-19",
    title: "Moins de texte au téléphone",
    highlights: [
      { text: "Au téléphone, la phrase d'explication en haut des pages tient en deux lignes." },
      { text: "Le site ALTAIR n'a plus de texte trop petit." },
    ],
  },
  {
    version: "0.627.0",
    date: "2026-12-19",
    title: "Un bouton « + » pour les gestes du quotidien",
    highlights: [
      { text: "Au téléphone, le bouton « + » ouvre en un geste : relevé, réception, panne, absence, commande." },
      { text: "Les alertes d'hygiène sonnent ; les résumés et rapports arrivent en silence dans vos notifications." },
    ],
  },
  {
    version: "0.626.0",
    date: "2026-12-19",
    title: "La même barre partout au téléphone",
    highlights: [
      { text: "Au téléphone, la barre du bas ne change plus d'un module à l'autre : Accueil, vos modules, Plus." },
      {
        text: "Planning du jour : sous une absence, ALTAIR propose les collègues libres pour la remplacer.",
        href: "/planning",
      },
      { text: "Sur tablette, les relevés et le nettoyage utilisent toute la largeur de l'écran." },
    ],
  },
  {
    version: "0.625.0",
    date: "2026-12-19",
    title: "Plus de page sans issue",
    highlights: [
      { text: "Un compte « RH et planning » arrive directement sur Équipe.", href: "/equipe" },
      { text: "Les liens vers une page que votre rôle ne peut pas ouvrir ne sont plus proposés." },
      { text: "Les applis iPhone et iPad sont déclarées en français sur l'App Store." },
    ],
  },
  {
    version: "0.624.0",
    date: "2026-12-19",
    title: "Coulisses : données mieux protégées",
    highlights: [
      {
        text: "La base refuse maintenant qu'un planning, une commande ou une fiche cite un salarié, un fournisseur ou un produit d'un autre client.",
      },
      {
        text: "Un salarié qui a un planning publié, une prime ou un compteur ajusté ne peut plus être supprimé par erreur : utilisez « Fin de contrat ».",
      },
      { text: "Les clôtures de caisse des serveurs acceptent des montants plus élevés." },
    ],
  },
  {
    version: "0.623.2",
    date: "2026-12-19",
    title: "RH : dirigeant non salarié et pays proposés",
    highlights: [
      {
        text: "Nouveau salarié : « Dirigeant non salarié » (gérant, président…) sans DPAE, sans paie ni heures de contrat, présent au planning.",
        href: "/equipe/nouveau",
      },
      { text: "Pays de naissance et nationalité : tapez les premières lettres, ALTAIR propose le pays." },
      { text: "Le salarié qui complète sa fiche a aussi les propositions de commune et d'adresse." },
    ],
  },
  {
    version: "0.623.1",
    date: "2026-12-19",
    title: "Commander : les vraies photos sur téléphone",
    highlights: [
      {
        text: "Dans l'application COMMANDE et sur le téléphone ou la tablette Achats du restaurant, les produits affichent enfin leur vraie photo au lieu d'un dessin.",
        href: "/achats/catalogue",
      },
    ],
    fixes: ["Un produit comme « Cuillère à café » n'affiche plus une tasse de café quand il n'a pas encore de photo."],
  },
  {
    version: "0.623.0",
    date: "2026-12-19",
    title: "Coulisses : tâches de nuit prêtes à tourner à part",
    highlights: [
      {
        text: "Les tâches automatiques (rappels, synchronisations, rapports) pourront tourner à part du site, pour qu'il reste rapide même pendant ces traitements.",
      },
    ],
  },
  {
    version: "0.622.0",
    date: "2026-12-19",
    title: "Coulisses : documentation et tests",
    highlights: [
      {
        text: "La description de toutes les données d'ALTAIR est maintenant produite automatiquement et toujours à jour.",
      },
      {
        text: "Chaque module a sa fiche, et de nouveaux tests vérifient les cas rares (contrats, suivi RH, commandes).",
      },
    ],
  },
  {
    version: "0.621.0",
    date: "2026-12-19",
    title: "Coulisses : code mieux rangé",
    highlights: [
      {
        text: "Le planning, la fiche salarié, le bon de commande et le centre d'alertes sont rangés en plus petits morceaux : rien ne change à l'écran, les prochaines corrections seront plus sûres.",
      },
    ],
  },
  {
    version: "0.620.0",
    date: "2026-12-19",
    title: "Coulisses : règles plus sûres",
    highlights: [
      {
        text: "Les paramètres de paie ne peuvent plus changer un mois déjà clôturé en finance : choisissez une date d'effet après ce mois.",
      },
      {
        text: "Quand une donnée de secours remplace une information indisponible, l'incident est noté pour être corrigé.",
      },
      { text: "Rangement du code pour éviter les régressions lors des prochaines mises à jour." },
    ],
  },
  {
    version: "0.619.0",
    date: "2026-12-19",
    title: "Coulisses : garde-fous de mise en ligne",
    highlights: [
      {
        text: "Chaque version mise en ligne est maintenant repérée précisément, pour revenir en arrière plus vite si besoin.",
      },
      {
        text: "Un contrôle automatique vérifie à chaque mise à jour que chaque restaurant ne voit que ses propres données.",
      },
      { text: "Les téléchargements et exports ont maintenant la même double protection par restaurant que les pages." },
      { text: "Les applications des stores sont construites à l'identique à chaque fois." },
    ],
  },
  {
    version: "0.618.2",
    date: "2026-12-19",
    title: "Tablette HACCP : chacun signe ses relevés",
    highlights: [
      {
        text: "Sur la tablette HACCP, touchez votre prénom (sans code) : vos relevés sont signés à votre nom.",
        href: "/haccp",
      },
      { text: "« Changer » en haut de l'écran pour passer la main à un collègue." },
    ],
  },
  {
    version: "0.618.0",
    date: "2026-12-19",
    title: "Sécurité : assistance tracée",
    highlights: [
      {
        text: "Quand l'équipe ALTAIR ouvre votre compte pour vous aider, le motif est toujours écrit dans votre journal.",
        href: "/administration/journal",
      },
      { text: "La page Sous-traitance liste tous les prestataires techniques d'ALTAIR.", href: "/sous-traitance" },
    ],
  },
  {
    version: "0.617.0",
    date: "2026-12-19",
    title: "Sécurité : journal et applications",
    highlights: [
      { text: "Le journal des actions de votre restaurant est encore mieux séparé de celui des autres restaurants." },
      {
        text: "Dans les applications ALTAIR, il faut se reconnecter au plus tard 90 jours après la dernière connexion.",
      },
    ],
  },
  {
    version: "0.615.0",
    date: "2026-12-19",
    title: "HACCP : finitions",
    highlights: [
      { text: "Congélateur : le signe « − » est déjà là. Tapez 19, ALTAIR enregistre −19 °C.", href: "/haccp/releves" },
      { text: "Les heures ne se coupent plus en fin de ligne (« 15 h 00 »)." },
      { text: "« Tout le HACCP » est plus court sur téléphone.", href: "/haccp/registres" },
      { text: "Le QR des PDF scellés renvoie toujours vers altair.paris." },
      { text: "Personnel : une carte « Nouveau salarié » rappelle les 3 gestes d'accueil.", href: "/haccp/personnel" },
    ],
  },
  {
    version: "0.614.0",
    date: "2026-12-19",
    title: "HACCP : accueil plus juste et vue de groupe",
    highlights: [
      {
        text: "L'accueil ne dit plus « Rien à faire » quand des tâches HACCP restent à faire : elles s'affichent avec leur heure limite.",
        href: "/haccp",
      },
      { text: "Une tuile HACCP ne passe au rouge qu'en cas de retard. Avant l'heure limite, elle est orange." },
      { text: "Changer le fournisseur d'un produit le remet « allergènes à vérifier »." },
      { text: "Le contrôle des huiles marche aussi sans réseau.", href: "/haccp/huiles" },
      {
        text: "Nouvelle « Vue de groupe » : tous vos établissements, du plus urgent au plus à jour.",
        href: "/haccp/groupe",
      },
    ],
  },
  {
    version: "0.613.0",
    date: "2026-12-19",
    title: "HACCP : méthode HACCP et alertes sanitaires",
    highlights: [
      {
        text: "Plan sanitaire : chaque famille de production a son diagramme. 4 cases oui/non disent si une étape est un point critique.",
        href: "/haccp/pms",
      },
      {
        text: "« Retrouver un lot » trouve aussi les préparations faites avec ce lot et les sites concernés.",
        href: "/haccp/tracabilite",
      },
      {
        text: "Nouvelle page « Alerte sanitaire » : rappel d'un fournisseur ou suspicion d'intoxication, avec qui prévenir.",
        href: "/haccp/alerte",
      },
      {
        text: "Textes officiels à jour : formation hygiène (arrêté du 12 février 2024), refroidissement rapide obligatoire en restauration collective.",
      },
    ],
  },
  {
    version: "0.612.0",
    date: "2026-12-19",
    title: "HACCP : des registres incontestables",
    highlights: [
      {
        text: "Un relevé saisi sans réseau ne peut plus être daté de plus de 12 h en arrière. S'il arrive en retard, c'est écrit.",
        href: "/haccp/temperatures",
      },
      {
        text: "Le plan de maîtrise sanitaire se valide seulement quand il est complet. Chaque version validée est gardée.",
        href: "/haccp/pms",
      },
      {
        text: "Le dossier pour le contrôleur montre ce qui était attendu, ce qui a été fait et les jours incomplets.",
        href: "/haccp/dossier",
      },
      { text: "Changer la plage d'un frigo demande un motif, gardé dans son historique." },
      { text: "Supprimer un établissement garde ses registres HACCP en PDF (HACCP › Archives)." },
    ],
  },
  {
    version: "0.611.5",
    date: "2026-12-19",
    title: "Documents des salariés mieux protégés",
    highlights: [
      {
        text: "Bulletins de paie, pièces d'identité, contrats et DPAE ne s'ouvrent plus que pour la direction, la RH et la comptable.",
      },
      { text: "La mention RQTH et le suivi médical renforcé sont masqués aux chefs, managers et contrôleurs." },
      { text: "Un manager peut toujours ranger un contrat ou une DPAE dans le dossier, sans pouvoir le relire." },
    ],
  },
  {
    version: "0.611.4",
    date: "2026-12-19",
    title: "Réponses aux avis plus sûres",
    highlights: [
      {
        text: "Une case « Publier toute seule » par note (3, 4 et 5 ★). Les avis 1 et 2 ★ ne partent jamais seuls : la réponse est prête, vous la validez.",
        href: "/administration/modules/reponses-avis",
      },
      {
        text: "Un avis sensible (facturation, hygiène, allergie…) ou écrit dans une autre langue vous attend avant toute réponse.",
      },
      {
        text: "Les réponses publiées avec « @[Prénom] » sont listées et se corrigent sur Google en un bouton.",
        href: "/administration/modules/reponses-avis",
      },
      { text: "« Répondre à tous les anciens avis » montre d'abord les réponses avant de les envoyer." },
    ],
  },
  {
    version: "0.611.3",
    date: "2026-12-19",
    title: "Corrections préparées plus vite",
    highlights: [
      {
        text: "Chaque amélioration est préparée et vérifiée plus vite avant sa mise en ligne, avec les mêmes contrôles.",
      },
    ],
  },
  {
    version: "0.611.0",
    date: "2026-12-19",
    title: "HACCP : écarts validés par un responsable",
    highlights: [
      {
        text: "Un écart se traite en un geste : choisissez ce qui a été fait, ajoutez quelques mots. Un responsable valide.",
        href: "/haccp/actions-correctives",
      },
      { text: "« ok » ou « vu » ne suffisent plus : il faut dire ce qui a été fait." },
      { text: "Une livraison ou une analyse du laboratoire non conforme ouvre un écart toute seule." },
      { text: "Un écart oublié est rappelé à 2 h, 24 h et 72 h." },
      { text: "Un résultat du laboratoire déjà rendu ne se corrige qu'avec un motif." },
    ],
  },
  {
    version: "0.610.4",
    date: "2026-12-19",
    title: "Mises à jour encore plus rapides",
    highlights: [
      { text: "Les améliorations arrivent en ligne encore 2 à 3 minutes plus tôt, avec les mêmes contrôles." },
    ],
  },
  {
    version: "0.610.2",
    date: "2026-12-19",
    title: "Mises à jour en ligne plus vite",
    highlights: [
      {
        text: "Chaque amélioration arrive sur ALTAIR environ deux fois plus vite après sa validation, avec les mêmes contrôles de sécurité.",
      },
    ],
  },
  {
    version: "0.610.1",
    date: "2026-12-19",
    title: "Sécurité renforcée",
    highlights: [
      { text: "Mise à jour de sécurité du moteur du site, publiée par son éditeur le 15 décembre." },
      {
        text: "Sur la fiche d'un salarié, le salaire n'est plus visible par le chef de cuisine ni par le contrôleur de gestion.",
      },
    ],
  },
  {
    version: "0.610.0",
    date: "2026-12-19",
    title: "Photo de profil Instagram visible",
    highlights: [
      {
        text: "La photo de votre compte Instagram s'affiche de nouveau sur la page Profil.",
        href: "/instagram/profil",
      },
    ],
  },
  {
    version: "0.609.0",
    date: "2026-12-19",
    title: "Achats : plus de brouillon fantôme",
    highlights: [
      { text: "L'accueil Achats ne compte plus une commande ouverte puis laissée vide." },
      {
        text: "Une commande pas encore envoyée apparaît dans « À faire maintenant », avec un lien pour la finir.",
        href: "/achats/accueil",
      },
    ],
  },
  {
    version: "0.608.0",
    date: "2026-12-19",
    title: "Réponses automatiques aux avis retrouvées",
    highlights: [
      {
        text: "Marketing › Google a de nouveau un onglet « Réponses automatiques » : une réponse par note et l'interrupteur « Automatique ».",
        href: "/administration/modules/reponses-avis",
      },
      { text: "Un bouton « Réponses automatiques » est aussi en haut de la page Avis." },
    ],
  },
  {
    version: "0.607.0",
    date: "2026-12-19",
    title: "Newsletters toujours depuis la boîte du restaurant",
    highlights: [
      {
        text: "Une newsletter part uniquement depuis la boîte Gmail reliée par le restaurant, jamais depuis celle d'ALTAIR.",
        href: "/equipe/emails",
      },
    ],
  },
  {
    version: "0.606.0",
    date: "2026-12-19",
    title: "Serveur à jour et mieux fermé",
    highlights: [
      { text: "Le serveur d'ALTAIR a reçu ses mises à jour et ferme une option SSH inutile." },
      { text: "Les en-têtes de sécurité ne sont plus envoyés en double." },
    ],
  },
  {
    version: "0.605.0",
    date: "2026-12-18",
    title: "Conditions d'utilisation plus claires",
    highlights: [
      {
        text: "Les conditions d'utilisation précisent qu'ALTAIR est un outil d'entraide gratuit et que chaque restaurant reste responsable de ce qu'il dépose et envoie.",
        href: "/cgu",
      },
      { text: "Le site public ne cite plus aucun autre logiciel : il présente seulement ALTAIR." },
      {
        text: "Nouvelle affiche « Pointeuse : information des salariés », prête à remplir et à imprimer.",
        href: "/rh/affichages",
      },
    ],
  },
  {
    version: "0.603.0",
    date: "2026-12-18",
    title: "Assistance ALTAIR plus discrète",
    highlights: [
      {
        text: "Quand l'équipe ALTAIR vous aide sur votre compte, le n° de sécurité sociale, l'IBAN, le titre de séjour et la santé de vos salariés restent masqués ; s'il faut les voir, c'est écrit dans votre journal.",
      },
      {
        text: "Si votre accès est suspendu, le propriétaire reçoit un e-mail qui l'explique.",
      },
    ],
  },
  {
    version: "0.602.0",
    date: "2026-12-18",
    title: "Gestes sensibles de l'équipe ALTAIR mieux protégés",
    highlights: [
      {
        text: "Si l'équipe ALTAIR donne un accès à un gérant de groupe dans votre compte, vous recevez un e-mail qui dit qui, où et à la demande de qui.",
      },
      {
        text: "Pendant une assistance, l'équipe ALTAIR ne peut plus inviter quelqu'un, changer un rôle, télécharger tout le compte ni demander sa fermeture : c'est à vous de le faire.",
      },
      {
        text: "Dans votre journal, ce que l'équipe ALTAIR fait pendant une assistance est écrit « Équipe ALTAIR (pour …) ».",
      },
    ],
  },
  {
    version: "0.601.0",
    date: "2026-12-18",
    title: "Finance : accès justes, écrans plus simples",
    highlights: [
      {
        text: "Deux résultats en tête : Mon argent (estimation) et Chiffres du comptable (officiel) ; le reste est dans « Détail ».",
        href: "/finance/mon-argent",
      },
      { text: "La comptabilité Pennylane (écritures, journaux) n'est visible que par la direction et le comptable." },
      {
        text: "Jeton Pennylane : lecture seule conseillée, l'écriture devient une option.",
        href: "/banque/pennylane",
      },
    ],
  },
  {
    version: "0.600.0",
    date: "2026-12-18",
    title: "Finance : écrire dans Pennylane sans risque",
    highlights: [
      {
        text: "Chaque geste qui change Pennylane (payée, rapprocher, valider…) demande une confirmation qui dit ce qui change.",
        href: "/finance/factures",
      },
      { text: "Une facture ventilée par votre comptable n'est plus écrasée par « Ranger » sans votre accord." },
      { text: "Un double clic ne crée plus deux factures dans Pennylane." },
    ],
  },
  {
    version: "0.599.0",
    date: "2026-12-18",
    title: "Finance : des chiffres vrais",
    highlights: [
      {
        text: "Le chiffre d'affaires de votre comptable compte par mois entier : plus de montant inventé jour par jour.",
        href: "/finance/mon-argent",
      },
      { text: "À payer : vos avoirs fournisseurs sont déduits du total.", href: "/finance/a-payer" },
      { text: "Une société Pennylane ne se relie qu'à un seul établissement : rien n'est compté deux fois." },
    ],
  },
  {
    version: "0.598.0",
    date: "2026-12-18",
    title: "Mon espace : pointer et voir l'équipe au même endroit",
    highlights: [
      {
        text: "Les salariés pointent depuis l'onglet « Pointer » de Mon espace, et le QR code de la borne y mène aussi.",
        href: "/mon-planning/pointer",
      },
      {
        text: "Mon espace › Planning : le planning de toute l'équipe et la liste des collègues, sans changer d'application.",
        href: "/mon-planning/equipe",
      },
      {
        text: "Pointeuse : un pointage oublié saisi la nuit du changement d'heure demande « avant » ou « après » le changement.",
        href: "/pointeuse",
      },
    ],
  },
  {
    version: "0.597.0",
    date: "2026-12-18",
    title: "RH : dossiers chiffrés et contrats vérifiés",
    highlights: [
      {
        text: "Bulletins de paie, contrats et DPAE sont chiffrés dans la base, comme les pièces d'identité.",
        href: "/equipe",
      },
      {
        text: "Fiche salarié : une alerte signale un CDD de plus de 18 mois, une période d'essai trop longue ou un temps partiel sous 24 h.",
        href: "/equipe",
      },
      {
        text: "Un salarié choisit son propre mot de passe avant de signer, et le planning signale un horaire changé trop tard pour un temps partiel.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.596.0",
    date: "2026-12-18",
    title: "Paie : les heures du contrat à part",
    highlights: [
      {
        text: "Fin de mois : les heures sup envoyées à la comptable sont seulement celles au-delà du contrat. Les heures majorées d'un 39 h, déjà dans son salaire, ont leur propre colonne.",
        href: "/rh/fin-de-mois",
      },
      {
        text: "Borne : un salarié qui a manqué son service du matin apparaît « Pas venu », même s'il revient le soir.",
        href: "/pointeuse/borne",
      },
      {
        text: "Planning : « Prévu » et « Fait » écrits sous chaque nom, et le prénom reste lisible au téléphone.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.593.0",
    date: "2026-12-18",
    title: "Documents des salariés mieux protégés",
    highlights: [
      { text: "Tous les documents des salariés sont chiffrés, plus seulement les pièces d'identité et de santé." },
      { text: "L'export « Tout télécharger » rend les pièces d'identité lisibles.", href: "/administration/donnees" },
      { text: "Les exports FEC et grand livre sont réservés à la direction et au comptable." },
    ],
  },
  {
    version: "0.592.0",
    date: "2026-12-19",
    title: "Nouvelle version des applis",
    highlights: [
      { text: "POINTEUSE et PLANNING peuvent vérifier que vous êtes au restaurant au moment de pointer au téléphone." },
      { text: "Sur iPhone, glissez depuis le bord gauche pour revenir en arrière ; partout, zoomez à deux doigts." },
      { text: "Tirez la page vers le bas pour l'actualiser." },
    ],
    fixes: ["Une ancienne version de l'appli pourra proposer sa mise à jour."],
  },
  {
    version: "0.591.0",
    date: "2026-12-19",
    title: "Applis : rester connecté et prévenu",
    highlights: [
      { text: "Dans les applis, vous restez connecté 30 jours, et chaque ouverture repart pour 30 jours." },
      {
        text: "L'appli PLANNING peut maintenant vous envoyer des notifications, par exemple quand votre planning change.",
      },
      { text: "La borne signale aussi un salarié qui a manqué le service du midi, même s'il travaille le soir." },
    ],
    fixes: [
      "Wi-Fi du restaurant : un téléphone déjà utilisé se connecte même si d'autres ont fait des erreurs de mot de passe.",
      "Pour déconnecter une tablette ou la borne, il faut maintenir le bouton rouge 2 secondes.",
      "L'accès « Pointeuse » ne montre plus les heures de toute l'équipe sur la semaine.",
    ],
  },
  {
    version: "0.590.0",
    date: "2026-12-19",
    title: "Applis : les fichiers s'ouvrent",
    highlights: [
      {
        text: "Dans les applis, une fiche de paie, un PDF ou un export s'ouvre dans le navigateur du téléphone, prêt à être enregistré ou partagé.",
      },
      {
        text: "En HACCP, un accès en lecture seule ne tombe plus sur « Accès refusé » : les tuiles mènent à l'historique.",
      },
    ],
    fixes: [
      "POINTEUSE : plus de cloche ni de menu qui menaient à une page refusée pour un salarié « planning seul ».",
      "COMMANDE : « Fournisseurs et prix » n'est plus coupé sur téléphone.",
    ],
  },
  {
    version: "0.589.0",
    date: "2026-12-19",
    title: "Achats : stock juste, même sans réseau",
    highlights: [
      {
        text: "Un inventaire compté dans une cave ou une chambre froide sans Internet reste sur le téléphone et part tout seul au retour du réseau.",
        href: "/stocks/inventaires",
      },
      {
        text: "Une perte se déclare en cl d'une bouteille ou au colis, jamais dans un mois clos.",
        href: "/stocks/pertes",
      },
      { text: "La rotation du stock compte vos réceptions de commande, même sans facture.", href: "/stocks/ecarts" },
    ],
    fixes: [
      "Franco en bouteilles : un fût ne compte plus pour une bouteille.",
      "Bière et vin sans alcool proposés à 5,5 % de TVA.",
    ],
  },
  {
    version: "0.588.0",
    date: "2026-12-19",
    title: "Achats : plus d'impasse ni de message trompeur",
    highlights: [
      {
        text: "Une commande ne peut plus être datée d'hier ni d'un jour où le fournisseur ne livre pas.",
        href: "/achats/commandes",
      },
      {
        text: "Les demandes d'avoir partent aussi sans boîte e-mail reliée, comme les commandes.",
        href: "/achats/avoirs",
      },
      { text: "Un seul nom, « Fiches techniques », partout dans le menu.", href: "/menus" },
    ],
    fixes: [
      "Une commande d'un autre établissement affiche un refus clair au lieu d'une erreur.",
      "Le premier inventaire explique comment valider même sans prix d'achat connu.",
      "Liens et textes qui menaient à des pages réservées corrigés ; prix de réception à 2 décimales.",
    ],
  },
  {
    version: "0.587.0",
    date: "2026-12-19",
    title: "Achats : chaque commande arrive vraiment au fournisseur",
    highlights: [
      {
        text: "Après le panier, chaque commande dit si l'e-mail est parti ou s'il faut la transmettre vous-même, avec le téléphone du fournisseur et le bon à télécharger.",
        href: "/achats/commandes",
      },
      {
        text: "Une commande dont l'e-mail n'est pas parti apparaît dans « À faire maintenant » jusqu'à ce que le fournisseur confirme.",
        href: "/achats/accueil",
      },
      { text: "Si une commande du panier est refusée, les autres partent quand même." },
    ],
  },
  {
    version: "0.586.0",
    date: "2026-12-19",
    title: "Site ALTAIR plus rapide",
    highlights: [
      { text: "Les pages du site s'affichent plus vite sur téléphone, avec des images plus légères." },
      { text: "Les titres sur Google et les aperçus partagés sur les réseaux sont plus nets." },
    ],
  },
  {
    version: "0.585.0",
    date: "2026-12-18",
    title: "Site ALTAIR : des textes exacts",
    highlights: [
      { text: "Le site présente maintenant le module Finance, avec Pennylane." },
      {
        text: "Les pages Marketing, Sécurité, Conditions d'utilisation et Confidentialité disent exactement ce que fait ALTAIR.",
      },
    ],
  },
  {
    version: "0.584.0",
    date: "2026-12-18",
    title: "Fidélité complète",
    highlights: [
      {
        text: "La carte de fidélité dans Apple Wallet se met à jour toute seule à chaque tampon.",
        href: "/clients/fidelite",
      },
      {
        text: "« Scanner une carte » : l'appareil photo de votre téléphone ou de votre tablette ouvre la carte du client, prête à tamponner.",
        href: "/clients/fidelite",
      },
      {
        text: "WhatsApp : la liste de vos clients d'accord et leurs contacts à importer, pour les joindre depuis WhatsApp Business.",
        href: "/whatsapp",
      },
    ],
  },
  {
    version: "0.583.0",
    date: "2026-12-18",
    title: "Marketing plus rapide",
    highlights: [
      {
        text: "La page Avis s'ouvre vite même avec des centaines d'avis, et vos plus anciens avis restent accessibles page par page.",
        href: "/reputation",
      },
      {
        text: "Une newsletter n'empêche plus vos confirmations de réservation de partir : la limite de Gmail compte tous les e-mails de la journée.",
        href: "/marketing",
      },
      {
        text: "Avant d'ouvrir votre page de réservation, indiquez combien de couverts chaque service peut prendre : plus de surbooking par Google.",
        href: "/reservations-google",
      },
      {
        text: "Mes fichiers affiche des vignettes légères : la liste s'ouvre vite, même en 4G.",
        href: "/mes-fichiers",
      },
    ],
  },
  {
    version: "0.582.0",
    date: "2026-12-18",
    title: "Marketing : plus rien qui mène nulle part",
    highlights: [
      {
        text: "Instagram et Facebook : le bloc « Automatique » est retiré. Vous publiez depuis « Programmer », où vous choisissez les réseaux et les hashtags (gardés pour la prochaine fois).",
        href: "/instagram/programmer",
      },
      {
        text: "Les chiffres de la page Avis disent d'où ils viennent : cliquez pour voir la source et la période.",
        href: "/reputation",
      },
      {
        text: "Réservations : toutes vos réservations à venir, avec un filtre « Venues de Google ». Le menu dit « Réservations » et « Clients », sans mots coupés.",
        href: "/reservations-google",
      },
    ],
  },
  {
    version: "0.581.0",
    date: "2026-12-18",
    title: "Fiches clients plus sûres",
    highlights: [
      {
        text: "Quelqu'un qui réserve avec le téléphone d'un de vos clients n'écrit plus rien sur sa fiche : une fiche à part est créée.",
        href: "/clients",
      },
      {
        text: "La fiche client garde la date et l'origine de chaque accord (e-mail, SMS, WhatsApp).",
        href: "/clients",
      },
      {
        text: "Une carte de fidélité scannée deux fois d'affilée ne compte qu'un tampon, et vos habitués ne sont plus effacés au bout de 3 ans.",
        href: "/clients/fidelite",
      },
    ],
  },
  {
    version: "0.580.0",
    date: "2026-12-18",
    title: "Administration ALTAIR plus discrète",
    highlights: [
      {
        text: "L'équipe ALTAIR ne voit plus aucun texte de votre compte (avis, e-mails, notes) dans ses outils techniques, ni le nom de vos salariés : seulement des chiffres et des rôles.",
      },
    ],
  },
  {
    version: "0.578.0",
    date: "2026-12-18",
    title: "DPAE : chaque société relie son espace urssaf.fr",
    highlights: [
      {
        text: "Dans la fiche de l'établissement, onglet Employeur : saisissez une fois les identifiants de votre espace urssaf.fr, puis « Envoyer la DPAE » part en un clic depuis la fiche du salarié.",
        href: "/equipe/employeur",
      },
      {
        text: "Le mot de passe est gardé chiffré et n'est jamais réaffiché. Les envois commencent en essai : passez en « Réel » quand l'essai est concluant.",
      },
    ],
  },
  {
    version: "0.577.0",
    date: "2026-12-18",
    title: "Achats : livraisons sur le téléphone et inventaire express",
    highlights: [
      {
        text: "Le téléphone prévient le matin des livraisons attendues dans la journée, puis le lendemain si une livraison n'est pas arrivée (une seule fois par commande).",
        href: "/notifications/preferences",
      },
      {
        text: "Écart lu sur un bon de livraison, commande à valider, commande validée ou refusée : notification sur le téléphone, réglable dans « Achats ».",
        href: "/notifications/preferences",
      },
      {
        text: "Inventaire express de la semaine : les 20 produits qui pèsent le plus, comptés en 5 minutes, avec les écarts en euros. Il ne change pas le stock.",
        href: "/stocks/inventaires/express",
      },
      {
        text: "Mes notifications : chaque téléphone affiche si le dernier envoi a été refusé, pour savoir s'il reçoit vraiment.",
        href: "/notifications/preferences",
      },
    ],
  },
  {
    version: "0.576.0",
    date: "2026-12-18",
    title: "Sauvegardes plus rapides et plus légères",
    highlights: [
      {
        text: "La sauvegarde de la base prend 40 secondes au lieu de 4 minutes et pèse trois fois moins : le site reste fluide pendant une mise à jour, même avec un an d'historique et 20 restaurants.",
      },
      {
        text: "Photos d'étiquettes en traçabilité : 1,5 Mo au plus. L'application les réduit toute seule, rien ne change pour vous.",
        href: "/haccp/tracabilite",
      },
    ],
  },
  {
    version: "0.575.0",
    date: "2026-12-18",
    title: "Instagram retrouvé tout seul",
    highlights: [
      {
        text: "Instagram rattaché à votre page Facebook après la liaison : ALTAIR le retrouve seul en quelques minutes, sans tout relier de nouveau.",
        href: "/instagram/profil",
      },
    ],
    fixes: [
      "La page Profil d'Instagram explique quoi faire quand aucun compte Instagram n'est rattaché, au lieu de rester vide.",
    ],
  },
  {
    version: "0.574.0",
    date: "2026-12-18",
    title: "Importer un relevé depuis la Trésorerie",
    highlights: [
      {
        text: "Sans Pennylane, un bouton « Importer un relevé » apparaît sur la Trésorerie : le solde se calcule sur vos relevés bancaires.",
        href: "/banque",
      },
    ],
  },
  {
    version: "0.573.2",
    date: "2026-12-18",
    title: "Scanner une carte de fidélité, groupes du Club justes",
    highlights: [
      {
        text: "Clients › Fidélité : « Scanner une carte » lit le QR de la carte du client avec l'appareil photo, aussi dans l'application MARKETING.",
        href: "/clients/fidelite",
      },
      {
        text: "Une fiche de groupe validée avec « OK » sur le site du Club n'est plus comptée « à valider sous 48 h » dans ALTAIR.",
        href: "/groupes",
      },
    ],
  },
  {
    version: "0.573.1",
    date: "2026-12-18",
    title: "Notifications enregistrées sous vos yeux",
    highlights: [
      {
        text: "Mes notifications : chaque case cochée s'enregistre tout de suite et affiche « Enregistré ».",
        href: "/notifications/preferences",
      },
    ],
  },
  {
    version: "0.573.0",
    date: "2026-12-18",
    title: "Onglets plus rapides",
    highlights: [
      { text: "Les onglets s'ouvrent presque instantanément : plus d'écran « Chargement… » entre deux pages." },
      { text: "Une fine barre en haut de l'écran montre qu'une page plus longue est en train de s'ouvrir." },
      { text: "Planning et Commander s'affichent plus vite, même en plein service.", href: "/planning" },
    ],
  },
  {
    version: "0.572.1",
    date: "2026-12-18",
    title: "Pennylane : vos vraies données, chiffres justes",
    highlights: [
      { text: "Trésorerie : les factures à payer sont bien retirées du solde prévu." },
      {
        text: "Sans caisse, le chiffre d'affaires saisi par votre comptable dans Pennylane remplit Mon argent et les charges fixes.",
        href: "/finance/mon-argent",
      },
      { text: "Pennylane est relu tout seul chaque jour, sans rien cocher.", href: "/banque/pennylane" },
    ],
  },
  {
    version: "0.572.0",
    date: "2026-12-18",
    title: "Sauvegarde hors serveur sur Backblaze",
    highlights: [
      { text: "La copie de sauvegarde de chaque nuit peut partir sur Backblaze B2, gratuit et sans carte bancaire." },
    ],
  },
  {
    version: "0.571.1",
    date: "2026-12-18",
    title: "Carte de fidélité protégée",
    highlights: [
      {
        text: "Un client déjà connu reçoit le lien de sa carte par e-mail : personne d'autre ne peut l'ouvrir en tapant son téléphone.",
        href: "/clients/fidelite",
      },
    ],
  },
  {
    version: "0.571.0",
    date: "2026-12-18",
    title: "Cartes de fidélité",
    highlights: [
      {
        text: "Vos clients s'inscrivent en scannant un QR au comptoir et gardent leur carte de fidélité sur leur téléphone.",
        href: "/clients/fidelite",
      },
      {
        text: "Un tampon en scannant leur carte, la récompense au bout de N tampons, et les chiffres du programme.",
        href: "/clients/fidelite",
      },
    ],
  },
  {
    version: "0.570.0",
    date: "2026-12-18",
    title: "Newsletter : ouvertures, clics et réservations",
    highlights: [
      {
        text: "Chaque newsletter montre combien de clients l'ont ouverte, ont cliqué et ont réservé après un clic.",
        href: "/marketing",
      },
      {
        text: "Aux normes CNIL : la mesure ne se fait que chez les clients qui l'acceptent par une case à part, et s'arrête en un clic.",
        href: "/clients",
      },
    ],
  },
  {
    version: "0.569.0",
    date: "2026-12-18",
    title: "Marketing et Réglages simplifiés",
    highlights: [
      {
        text: "Avis : les 5 derniers par défaut (5, 10, 20, 50 ou 100 au choix) et l'analyse des notes à côté de la répartition.",
        href: "/reputation",
      },
      {
        text: "Réponses aux avis : publiées 1 heure après l'avis, avec une phrase sur ce que le client a aimé ou regretté.",
        href: "/administration/modules/reponses-avis",
      },
      {
        text: "Réglages › Connexions : Google, Facebook et Instagram se relient à un seul endroit.",
        href: "/administration/connexions",
      },
      { text: "Instagram et Facebook : statistiques réunies sur une page.", href: "/reseaux-sociaux/statistiques" },
      { text: "Notifications : chacun règle les siennes dans Mon compte.", href: "/notifications/preferences" },
      {
        text: "Retirés : Mes notes partout, Visible partout, balisage, fiche à copier, Nouveau client, historique et modèles des notifications.",
      },
    ],
  },
  {
    version: "0.568.0",
    date: "2026-12-18",
    title: "Charges fixes et résultat du mois",
    highlights: [
      {
        text: "Finance › Charges fixes : bail, électricité, gaz, eau, assurance… lus tout seuls dans Pennylane, poste par poste.",
        href: "/finance/charges-fixes",
      },
      {
        text: "Ce qui manque s'ajoute en quatre champs (quoi, montant, fréquence, depuis quand) et se répète tout seul.",
      },
      { text: "Chaque mois en trois chiffres : CA de la caisse, charges, résultat, avec le CA jour par jour." },
    ],
  },
  {
    version: "0.567.0",
    date: "2026-12-18",
    title: "Derniers points de l'audit",
    highlights: [
      {
        text: "Tout le HACCP : vue de tous vos établissements, l'état le plus grave en premier.",
        href: "/haccp/registres",
      },
      { text: "Mercuriale en photo : choisissez la colonne de prix quand il y en a plusieurs (kilo, colis)." },
      { text: "Shift de nuit au changement d'heure : les heures comptent le temps réellement passé." },
    ],
  },
  {
    version: "0.566.0",
    date: "2026-12-18",
    title: "Site vitrine plus rapide",
    highlights: [
      { text: "L'accueil du site s'affiche tout de suite : l'introduction animée avec le logo est retirée." },
      { text: "Sur téléphone, les effets d'arrière-plan sont allégés : la page s'affiche et défile sans à-coups." },
    ],
  },
  {
    version: "0.565.0",
    date: "2026-12-18",
    title: "DPAE prête à brancher",
    highlights: [
      {
        text: "DPAE : les identifiants URSSAF se posent par les secrets GitHub ; essai par défaut avant les vraies DPAE.",
      },
    ],
  },
  {
    version: "0.564.0",
    date: "2026-12-18",
    title: "Deuxième vague de corrections",
    highlights: [
      { text: "Planning : « Valider tel que prévu » ne touche plus les journées déjà pointées." },
      { text: "Paie : repos hebdomadaire de 35 h contrôlé et repos à créditer dans l'export." },
      { text: "RGPD : délai légal d'un mois affiché pour chaque demande.", href: "/conformite/rgpd" },
      { text: "Mon planning : demandez une correction de votre fiche depuis « Moi »." },
    ],
  },
  {
    version: "0.563.0",
    date: "2026-12-18",
    title: "Corrections issues d'un second audit",
    highlights: [
      { text: "Réception : contrôle visuel (emballages, étiquettes) noté au registre HACCP avec les températures." },
      { text: "Commandes : un envoi groupé interrompu se relance sans renvoyer les bons déjà partis." },
      { text: "Pointeuse : les pointages gardés hors réseau partent par lots, sans en perdre." },
      { text: "Planning : durées maximales HCR par métier et pause signalée dès 6 h atteintes." },
    ],
  },
  {
    version: "0.562.0",
    date: "2026-12-18",
    title: "Mise en place calculée",
    highlights: [
      {
        text: "Fiches techniques › Mise en place : couverts prévus → préparations et produits à sortir.",
        href: "/menus/mise-en-place",
      },
    ],
  },
  {
    version: "0.561.0",
    date: "2026-12-18",
    title: "Allergènes : chaque restaurant montre ses plats",
    highlights: [
      {
        text: "Matrice des allergènes : choisissez les plats servis par chaque restaurant pour sa page QR.",
        href: "/menus/allergenes",
      },
      { text: "Une correction d'allergène s'affiche aussitôt sur la page des clients." },
    ],
  },
  {
    version: "0.560.0",
    date: "2026-12-18",
    title: "Pointeuse : photo tirée au sort par ALTAIR",
    highlights: [
      { text: "En mode « Au hasard », c'est ALTAIR qui décide quand la borne prend la photo, plus la tablette." },
    ],
  },
  {
    version: "0.559.0",
    date: "2026-12-18",
    title: "Vos salariés déclarent leurs disponibilités",
    highlights: [
      {
        text: "Dans Mon espace, onglet Moi : « Mes disponibilités », jour par jour.",
        href: "/mon-planning/disponibilites",
      },
      { text: "Au planning, un rappel s'affiche si un shift tombe sur un jour indisponible." },
    ],
  },
  {
    version: "0.558.0",
    date: "2026-12-18",
    title: "Pièces des salariés chiffrées",
    highlights: [{ text: "Pièces d'identité et documents de santé de vos salariés sont chiffrés." }],
  },
  {
    version: "0.557.0",
    date: "2026-12-18",
    title: "HACCP : chaque relevé a un nom",
    highlights: [{ text: "Sur la tablette HACCP, touchez votre prénom : vos relevés portent votre nom, sans code." }],
  },
  {
    version: "0.556.0",
    date: "2026-12-18",
    title: "Petites corrections",
    highlights: [
      { text: "Le document unique (DUERP) est dans RH › Contrôle." },
      { text: "Le sirop de rose n'est plus proposé à la TVA du vin." },
      { text: "Les codes-barres courts (UPC-E) sont reconnus." },
      { text: "L'accueil du site s'affiche tout de suite." },
    ],
  },
  {
    version: "0.555.0",
    date: "2026-12-18",
    title: "Factures à deux taux de TVA",
    highlights: [{ text: "Déposez dans Pennylane une facture à deux taux : une ligne par taux, au centime." }],
  },
  {
    version: "0.554.0",
    date: "2026-12-18",
    title: "Planning : temps partiel surveillé",
    highlights: [
      { text: "Temps partiel : alerte si la journée a deux coupures ou une coupure de plus de 2 h." },
      { text: "Photo à chaque pointage : un motif écrit est demandé." },
    ],
  },
  {
    version: "0.553.0",
    date: "2026-12-18",
    title: "HACCP : tablette plus discrète",
    highlights: [
      { text: "La tablette de cuisine ne montre plus les attestations ni les signatures des salariés." },
      { text: "Boutons plus grands sur la page Sondes." },
      { text: "Les photos de réception et de nettoyage sont gardées 3 ans, puis effacées." },
    ],
  },
  {
    version: "0.552.0",
    date: "2026-12-18",
    title: "Inscription plus courte",
    highlights: [
      { text: "L'inscription ne montre que l'essentiel : le reste se remplit avec le SIRET." },
      { text: "Un nouveau restaurant peut inviter toute son équipe dès le premier jour." },
    ],
  },
  {
    version: "0.551.0",
    date: "2026-12-18",
    title: "Sécurité : moins de détails publics",
    highlights: [
      { text: "Le site ne dévoile plus les règles de blocage des connexions." },
      { text: "Les outils de mise en ligne sont à jour." },
    ],
  },
  {
    version: "0.550.0",
    date: "2026-12-17",
    title: "Finitions : IA, clavier et noms",
    highlights: [
      { text: "La lecture des bons de livraison par l'IA marche de nouveau, avec la lecture locale en secours." },
      { text: "Au clavier : un lien « Aller au contenu » et un contour visible partout." },
      { text: "Un seul nom par écran : Fiches techniques, Clients, Notifications." },
      { text: "Tout nouveau mot de passe compte au moins 12 caractères ; les vôtres restent valables." },
    ],
  },
  {
    version: "0.549.0",
    date: "2026-12-17",
    title: "Serveur et applis : plus solides",
    highlights: [
      { text: "La relance automatique du serveur fonctionne vraiment, et un retour arrière remet tout." },
      { text: "La borne de pointage et les tablettes gardent l'écran allumé." },
      { text: "Le HACCP s'ouvre plus vite : il ne relit plus tout l'historique." },
      { text: "Les copies des e-mails envoyés sont effacées au bout de 12 mois." },
      { text: "Une copie chiffrée de la base peut partir chaque nuit hors du serveur." },
    ],
  },
  {
    version: "0.548.0",
    date: "2026-12-17",
    title: "Marketing et site : à jour",
    highlights: [
      {
        text: "Vos publications Instagram et Facebook partent d'une photo de Mes fichiers.",
        href: "/instagram/programmer",
      },
      { text: "La page de réservation dit à vos clients comment exercer leurs droits." },
      { text: "La connexion Facebook et Instagram indique qu'elle attend l'accord de Meta." },
      { text: "Le site public ne montre plus Ma carte ni Affichage, captures refaites." },
    ],
  },
  {
    version: "0.547.0",
    date: "2026-12-17",
    title: "Finance : des chiffres sans faux pas",
    highlights: [
      { text: "La lecture Pennylane longue continue toute seule, sans erreur ni double lecture." },
      { text: "Pas d'impôt affiché sur une période en perte, et « Perte de … » écrit comme tel." },
      { text: "Mots français partout : coût nourriture, coût boissons, coût du personnel." },
      { text: "Les factures Pennylane sans TVA sont signalées dans la trésorerie prévue." },
      {
        text: "Sans fichier de caisse, Mon argent vous mène au chiffre d'affaires de votre comptable.",
        href: "/finance/mon-argent",
      },
    ],
  },
  {
    version: "0.546.0",
    date: "2026-12-17",
    title: "HACCP : plus de fausses alertes",
    highlights: [
      {
        text: "Déclarez vos fermetures exceptionnelles (congés, travaux) : plus d'alerte ces jours-là.",
        href: "/haccp/heures",
      },
      { text: "Le nettoyage « après chaque service » est attendu le midi et le soir." },
      { text: "Sans réseau, le nettoyage et le refroidissement sont gardés avec leur heure réelle, puis envoyés." },
      { text: "Un refroidissement déjà froid à temps affiche « Mesure de fin à prendre » et non « hors délai »." },
      { text: "La tablette de cuisine ne montre plus les attestations, les signatures ni le dossier PDF." },
      { text: "Dossier PDF plus rapide et exact, historiques par pages de 100." },
    ],
  },
  {
    version: "0.545.0",
    date: "2026-12-17",
    title: "Paie : des heures justes",
    highlights: [
      {
        text: "Les heures sup converties en repos ne sont plus payées en plus, et le repos se calcule au-delà du contrat.",
      },
      { text: "Un service de nuit, de 22 h à 6 h, reste sur une seule journée à la pointeuse." },
      { text: "La signature est demandée partout pour pointer : borne, QR code, téléphone, même hors connexion." },
      {
        text: "Une arrivée pointée sans départ est signalée avant l'envoi de la paie.",
        href: "/pointeuse/paie",
      },
      { text: "Le planning vous alerte aussi quand un salarié travaille dans un autre de vos restaurants." },
      { text: "Masse salariale, Mon argent et Bénéfice donnent maintenant le même montant (congés payés compris)." },
    ],
  },
  {
    version: "0.544.0",
    date: "2026-12-17",
    title: "Pennylane dans ALTAIR : fournisseurs, banque, ventes, comptabilité et temps réel",
    highlights: [
      {
        text: "Factures : « Déposer une facture » envoie un PDF ou une photo dans Pennylane, avec le fournisseur, le montant et la TVA.",
        href: "/finance/factures/deposer",
      },
      {
        text: "Sur une facture : la ranger dans une catégorie, valider sa comptabilité ou défaire un rapprochement, d'un clic.",
        href: "/finance/factures",
      },
      {
        text: "Trésorerie › Opérations : les paiements à justifier, justifiés d'un clic par la bonne facture ou par un justificatif déposé.",
        href: "/banque/mouvements",
      },
      {
        text: "Factures › Clients : facturer un client depuis ALTAIR, finaliser, envoyer par Pennylane, marquer payée.",
        href: "/finance/factures/clients",
      },
      {
        text: "Mon argent › Écritures et Exports : les écritures de Pennylane, le FEC et le grand livre en un clic.",
        href: "/finance/comptable/ecritures",
      },
      {
        text: "Pennylane relu toutes les 5 minutes quand une facture ou une opération change.",
        href: "/banque/pennylane",
      },
    ],
  },
  {
    version: "0.543.0",
    date: "2026-12-17",
    title: "Les 5 applications ALTAIR sont sur l'App Store",
    highlights: [
      {
        text: "HACCP, Planning, Pointeuse, Commande et Marketing s'installent maintenant sur iPhone et iPad depuis l'App Store, comme sur Android depuis Google Play. Les liens sont sur l'accueil du site.",
      },
    ],
  },
  {
    version: "0.542.0",
    date: "2026-12-17",
    title: "Sécurité : dernières finitions",
    highlights: [
      { text: "Un double clic sur « Envoyer la DPAE » n'envoie plus jamais deux déclarations à l'URSSAF." },
      { text: "Le site impose HTTPS plus fortement et indique comment signaler une faille de sécurité." },
    ],
  },
  {
    version: "0.541.0",
    date: "2026-12-17",
    title: "Applis : plus d'impasses",
    highlights: [
      { text: "Dans l'appli POINTEUSE, un salarié qui n'a que son planning arrive directement sur son pointage." },
      { text: "Les fiches de paie et documents du salarié s'ouvrent dans toutes les applis ALTAIR." },
      { text: "Un lien qui sortirait de l'appli est masqué : plus de page sans issue." },
      { text: "Au téléphone, la barre du bas du HACCP garde ses propres raccourcis." },
      {
        text: "Une page d'Achats réservée à l'administration vous amène à la page la plus proche. « Dates limites » est ouverte à tous les restaurants.",
        href: "/stocks/dates-limites",
      },
      { text: "Instagram et Facebook : les pages Nouvelle publication, Idées et Réglages s'ouvrent enfin." },
      { text: "Une notification de réservation en ligne vous amène à Réservations Google, où elle se confirme." },
      { text: "Un téléphone déconnecté ne reçoit plus les notifications du compte qu'il a quitté." },
    ],
  },
  {
    version: "0.540.0",
    date: "2026-12-17",
    title: "Finance : la facture comme dans Pennylane",
    highlights: [
      {
        text: "Factures : cliquez sur une facture pour la voir en grand, la zoomer ou la télécharger.",
        href: "/finance/factures",
      },
      {
        text: "Modifier, marquer payée ou à payer, rapprocher le paiement en banque et relier la commande dans Pennylane, d'un clic.",
        href: "/finance/factures",
      },
    ],
  },
  {
    version: "0.539.0",
    date: "2026-12-17",
    title: "Finance : relier Pennylane pas à pas",
    highlights: [
      {
        text: "Finance › Pennylane : les cases à cocher pour créer votre token, avec les mêmes mots que la page Pennylane.",
        href: "/banque/pennylane",
      },
    ],
  },
  {
    version: "0.538.0",
    date: "2026-12-17",
    title: "Serveur encore mieux protégé",
    highlights: [
      { text: "Le serveur freine les envois répétés sur les pages de connexion, d'inscription et de mot de passe." },
      { text: "Les réglages de protection de la connexion sont gardés secrets sur le serveur." },
    ],
  },
  {
    version: "0.537.0",
    date: "2026-12-17",
    title: "Confidentialité : ce qu'ALTAIR fait des données Google",
    highlights: [
      {
        text: "La politique de confidentialité explique ce qu'ALTAIR lit sur votre fiche Google quand vous la reliez, ce qu'il en fait, et ce qu'il ne fait jamais (ni revente, ni publicité). C'est ce que Google demande pour valider l'application ALTAIR.",
        href: "/confidentialite#donnees-google",
      },
    ],
  },
  {
    version: "0.536.0",
    date: "2026-12-17",
    title: "Connexion encore mieux protégée",
    highlights: [
      {
        text: "Trop d'essais de mot de passe ? Les réponses ralentissent, puis la connexion se bloque un moment. Votre propre téléphone ou ordinateur, déjà utilisé, passe toujours.",
      },
      {
        text: "Si quelqu'un essaie beaucoup de mots de passe sur votre compte, vous recevez une alerte. « Mot de passe oublié » rouvre tout de suite votre compte.",
      },
      { text: "Les nouveaux comptes envoient moins d'e-mails par la boîte d'ALTAIR pendant leur première semaine." },
    ],
  },
  {
    version: "0.535.0",
    date: "2026-12-17",
    title: "Groupes du Club : le menu et la TVA dans ALTAIR",
    highlights: [
      {
        text: "Fiche du groupe : la formule, le menu plat par plat, les infos et les créneaux d'arrivée sont recopiés depuis la fiche PDF du Club. La direction voit aussi le prix, la TVA 10 % et 20 % et le montant HT.",
        href: "/groupes",
      },
    ],
  },
  {
    version: "0.534.0",
    date: "2026-12-17",
    title: "Le gérant d'un groupe devient Administrateur",
    highlights: [
      {
        text: "Le gérant d'un groupe d'établissements a le rôle Administrateur (et non plus Directeur) dans chaque restaurant coché du groupe : il gère aussi les équipes, les accès et les réglages, toujours limité aux établissements du groupe. Les gérants déjà ajoutés passent Administrateur tout seuls.",
      },
    ],
  },
  {
    version: "0.532.0",
    date: "2026-12-17",
    title: "Admin ALTAIR : un espace rangé pour le fondateur",
    highlights: [
      {
        text: "En haut de la page Clients : restaurants inscrits, nouveaux de la semaine, modules choisis, santé du site et inscriptions. Des chiffres, jamais le contenu des restaurants.",
        href: "/plateforme",
      },
      { text: "Cinq onglets seulement : Clients, Groupes, Contenus partagés, Site et Technique." },
      {
        text: "Sur la fiche d'un client, ajoutez un établissement à un groupe ou retirez-le d'un clic.",
      },
      {
        text: "Le sélecteur sous le logo s'appelle « Aider un restaurant », avec une recherche quand la liste est longue.",
      },
    ],
  },
  {
    version: "0.531.0",
    date: "2026-12-17",
    title: "Le lien d'un gérant de groupe marche",
    highlights: [
      {
        text: "Le gérant ajouté à un groupe d'établissements (Admin ALTAIR › Groupes) peut enfin choisir son mot de passe avec son lien : il n'a plus « Ce lien n'est plus valable ».",
      },
    ],
  },
  {
    version: "0.530.0",
    date: "2026-12-17",
    title: "Le lien de l'espace salarié marche à tous les coups",
    highlights: [
      {
        text: "Si vous renvoyez l'accès ou changez les modules d'un salarié avant qu'il ait cliqué, son premier e-mail reste bon : il n'a plus « Ce lien n'est plus valable ».",
      },
      {
        text: "Un salarié qui a déjà créé son mot de passe et rouvre l'e-mail arrive sur la page de connexion, avec un message clair.",
      },
      {
        text: "Lien expiré ou incomplet : la page explique pourquoi et propose « Se connecter » et « Mot de passe oublié », plus d'impasse.",
      },
    ],
  },
  {
    version: "0.528.0",
    date: "2026-12-17",
    title: "Admin ALTAIR : aider un restaurant plus vite",
    highlights: [
      {
        text: "Au téléphone, chaque client est une carte avec « Se connecter » toujours visible ; la liste montre la ville, les modules et le groupe.",
        href: "/plateforme",
      },
      {
        text: "La fiche d'un client dit qui appeler : propriétaire, téléphones et e-mails des établissements, SIREN et SIRET, groupe.",
      },
      {
        text: "Avant de vous connecter, vous pouvez noter un motif ; la fiche garde l'historique des assistances (date, durée, motif).",
      },
      { text: "Pendant une assistance, le bandeau affiche le temps restant avant la fin des 2 heures." },
    ],
  },
  {
    version: "0.527.0",
    date: "2026-12-17",
    title: "Un journal qui se lit",
    highlights: [
      {
        text: "Le journal dit en mots ce qui s'est passé (« Commande fournisseur envoyée », « Fournisseur : modification · Modifié : franco ») et nomme le salarié, le fournisseur ou le restaurant concerné.",
        href: "/administration/journal",
      },
      { text: "Un bouton par module (HACCP, Achats, RH et Planning, Pointeuse…) pour ne voir que ses événements." },
      { text: "Sur téléphone, le journal se lit en cartes, sans tableau à faire glisser." },
      { text: "Les codes techniques restent disponibles, repliés sous « Détail technique »." },
    ],
  },
  {
    version: "0.526.0",
    date: "2026-12-17",
    title: "Un vrai menu Réglages",
    highlights: [
      {
        text: "Réglages a maintenant 6 entrées : Mon compte, Mes restaurants, Équipe et accès, Notifications, Modules, Journal et données.",
        href: "/administration",
      },
      {
        text: "Nouvelle page « Réglages des modules » : les heures HACCP, les équipements, les seuils d'achat, la borne et les tablettes de chaque module, au même endroit.",
        href: "/administration/modules",
      },
      {
        text: "Mes restaurants tient sur un écran : créer une société ou un restaurant se fait avec un bouton « + », et la suppression est rangée à part, en bas de la fiche.",
      },
      {
        text: "Chaque membre a un seul écran d'accès : ses modules et ses restaurants en haut, le réglage fin replié dessous.",
        href: "/administration/membres",
      },
      {
        text: "La fiche d'un restaurant est en 3 onglets (Identité, Employeur, Signature) avec un point orange sur ce qu'il reste à compléter.",
      },
    ],
  },
  {
    version: "0.525.0",
    date: "2026-12-17",
    title: "Admin ALTAIR : aider les restaurants sans les surveiller",
    highlights: [
      {
        text: "L'Admin ALTAIR ne montre plus les salariés, pointages, relevés HACCP, commandes, inventaires ni les clients des restaurants. Pour aider un restaurant, « Se connecter » depuis sa fiche reste là.",
      },
      { text: "Les groupes d'établissements se lient et se séparent toujours depuis l'Admin ALTAIR." },
      { text: "Le cube de la base de données ne compte plus que l'activité (nombre d'écritures)." },
    ],
  },
  {
    version: "0.524.0",
    date: "2026-12-17",
    title: "Un code rangé pour les développeurs",
    highlights: [
      {
        text: "Rien ne change à l'écran : le code d'ALTAIR est rangé par domaine (HACCP, Achats, Équipe, Finance…) et mis en forme automatiquement, pour qu'un développeur s'y retrouve tout de suite.",
      },
    ],
  },
  {
    version: "0.523.0",
    date: "2026-12-17",
    title: "Marketing : « Mes fichiers » remplace Ma carte, Affichage et Calendrier",
    highlights: [
      {
        text: "Nouveau : Marketing › Mes fichiers. Déposez vos menus, affiches et visuels d'événement finis (PDF ou image, faits sur Canva ou ailleurs) : ils restent rangés au même endroit, prêts à être rouverts, imprimés ou téléchargés.",
        href: "/mes-fichiers",
      },
      {
        text: "Ma carte, Affichage et le Calendrier marketing sont retirés : ALTAIR ne crée ni ne modifie d'images. Les cartes PDF déjà déposées ont été recopiées dans Mes fichiers.",
      },
    ],
  },
  {
    version: "0.522.0",
    date: "2026-12-17",
    title: "Réglages plus clairs et plus sûrs",
    highlights: [
      {
        text: "Un gérant qui n'a accès qu'à un restaurant ne voit plus que sa société dans Administration, plus les autres sociétés ni les parts du groupe.",
        href: "/administration",
      },
      {
        text: "Sur tablette, le menu « Module ▾ » remplace la bande du haut : Réglages ne se cache plus derrière le choix du restaurant.",
      },
      {
        text: "Sur téléphone, les rôles d'un membre se choisissent avec 3 gros boutons par module (Aucun, Lecture seule, Lecture et modification).",
      },
      {
        text: "Dans Réglages, la barre du bas propose Réglages, Journal, Mon compte et Alertes ; Mon compte et vos alertes sont rangés dans Réglages.",
      },
      {
        text: "Les droits et les notifications ne montrent plus que vos modules ouverts : plus de boîte à idées, de plan de salle ou de SMS simulés.",
        href: "/notifications/preferences",
      },
    ],
  },
  {
    version: "0.520.0",
    date: "2026-12-17",
    title: "« Tout le HACCP » plus clair",
    highlights: [
      {
        text: "Chaque page HACCP a maintenant son icône et sa phrase d'explication, rangée en trois parties de couleur : Registres, Dossier de contrôle, Réglages.",
        href: "/haccp/registres",
      },
      {
        text: "Une recherche trouve une page par un mot du métier (« friteuse » ouvre Huiles), et des boutons n'affichent qu'une partie ou seulement ce qui est à reprendre.",
      },
      {
        text: "Des pastilles disent où vous en êtes (À jour, À reprendre, Urgent), d'après la visite blanche des 30 derniers jours.",
      },
    ],
  },
  {
    version: "0.519.0",
    date: "2026-12-16",
    title: "Les groupes du Club arrivent dans ALTAIR",
    highlights: [
      {
        text: "Marketing › Groupes : les groupes du Club des restaurants (nouveaux, modifiés, annulés, à valider) avec les personnes, le service, la fiche PDF du Club et l'historique des changements. Le tarif reste réservé à la direction.",
        href: "/groupes",
      },
      {
        text: "Planning : sous chaque jour, le nombre de personnes réservées en groupe, midi et soir. Un groupe annulé disparaît tout seul.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.518.0",
    date: "2026-12-16",
    title: "Un site plus homogène",
    highlights: [
      {
        text: "Les suppressions demandent confirmation dans une seule et même fenêtre ALTAIR, au lieu de la boîte du navigateur.",
      },
      { text: "Les textes disent « 4 alertes » ou « 1 ligne importée » au lieu de « alerte(s) »." },
      {
        text: "Les filtres s'appliquent dès que vous choisissez, sans bouton « Afficher » ; la période propose « Ce mois », « Mois dernier », « 30 jours », « Cette année » et s'écrit en toutes lettres.",
      },
      {
        text: "Quand un enregistrement se fait en bas d'une longue page, la confirmation apparaît aussi en bas de l'écran.",
      },
    ],
  },
  {
    version: "0.517.0",
    date: "2026-12-16",
    title: "Achats : reprendre ses fournisseurs dans un nouveau restaurant",
    highlights: [
      {
        text: "Fournisseurs › Exporter : un fichier avec vos fournisseurs, leur planning (jours de livraison, heure limite, franco), leurs logos, vos produits, vos prix et vos catégories avec leurs images.",
        href: "/fournisseurs",
      },
      {
        text: "Dans le nouveau restaurant : Fournisseurs › Importer › « Depuis un autre établissement ALTAIR ». Vous saisissez seulement votre numéro client chez chaque fournisseur.",
        href: "/fournisseurs/importer",
      },
    ],
  },
  {
    version: "0.512.0",
    date: "2026-12-16",
    title: "Site public : « Connexion » de nouveau lisible",
    highlights: [
      {
        text: "Sur les grands écrans, le lien « Connexion » en haut à droite du site ne se superpose plus au menu.",
        href: "/decouvrir",
      },
    ],
  },
  {
    version: "0.508.0",
    date: "2026-12-16",
    title: "Plus de numéro de version en bas des pages",
    highlights: [
      {
        text: "Le numéro de version n'apparaît plus en bas des pages, ni dans le logiciel, ni sur le site, ni dans les applications.",
      },
    ],
  },
  {
    version: "0.506.0",
    date: "2026-12-16",
    title: "HACCP : rappels alimentaires 5 par page",
    highlights: [
      {
        text: "Les rappels alimentaires des 30 derniers jours s'affichent 5 par 5, les plus récents d'abord, avec Précédent et Suivant.",
        href: "/haccp/rappels",
      },
    ],
  },
  {
    version: "0.499.0",
    date: "2026-12-16",
    title: "Applications : plus d'écran blanc après la connexion",
    highlights: [
      {
        text: "Dans les applications ALTAIR (HACCP, Planning, Pointeuse, Commande, Marketing), la connexion ouvre toujours le module : plus de page blanche, sur iPad comme sur téléphone.",
      },
      {
        text: "Nouvelle page Assistance : nous contacter, questions fréquentes, suppression du compte.",
        href: "/assistance",
      },
    ],
  },
  {
    version: "0.498.0",
    date: "2026-12-16",
    title: "Adresse IP du journal effacée après 1 an",
    highlights: [
      {
        text: "Le journal « qui a fait quoi » efface l'adresse IP de chaque action au bout d'un an ; le reste est gardé comme preuve.",
        href: "/administration/donnees/conservation",
      },
    ],
  },
  {
    version: "0.497.0",
    date: "2026-12-16",
    title: "La base de données surveillée chaque nuit",
    highlights: [
      {
        text: "Chaque nuit, ALTAIR vérifie que les données de chaque restaurant restent cloisonnées ; au moindre écart, une alerte part par e-mail.",
        href: "/plateforme/base-de-donnees/sante",
      },
      {
        text: "La taille de chaque table est mesurée chaque jour : une croissance anormale est signalée dans l'administration.",
      },
    ],
  },
  {
    version: "0.496.0",
    date: "2026-12-16",
    title: "Plus vite à l'ordinateur",
    highlights: [
      {
        text: "Recherche : la loupe en haut à droite, ou Ctrl K, trouve une page, un salarié, un fournisseur, un produit ou une fiche.",
      },
      {
        text: "Raccourcis clavier facultatifs : N pour « Nouveau », G puis R pour RH & Planning, G puis A pour Achats… ; ? les affiche tous.",
      },
      {
        text: "Accueil : « Vos pages » rassemble les 4 dernières pages ouvertes, et les tâches sont rangées selon le moment de la journée (la règle est écrite sous le titre).",
        href: "/",
      },
    ],
  },
  {
    version: "0.495.0",
    date: "2026-12-16",
    title: "Plus simple au téléphone",
    highlights: [
      {
        text: "Équipe au téléphone : une carte par salarié, un bouton « Filtres » et « Ajouter » en bas à droite.",
        href: "/equipe",
      },
      {
        text: "Planning : le nombre d'alertes de la semaine s'affiche à côté de « Publier » ; elles ne bloquent rien.",
        href: "/planning",
      },
      { text: "Accueil : une même tâche pour plusieurs restaurants tient sur une seule ligne." },
      {
        text: "Mon argent : bénéfice et chiffre d'affaires en grand ; « Liquide » s'appelle maintenant « Boissons (coût) ».",
        href: "/finance/mon-argent",
      },
    ],
  },
  {
    version: "0.494.0",
    date: "2026-12-16",
    title: "RH : plus d'entretiens",
    highlights: [
      {
        text: "L'onglet Entretiens et ses alertes sont retirés du module RH, comme demandé. Les entretiens déjà saisis restent enregistrés.",
        href: "/rh",
      },
    ],
  },
  {
    version: "0.493.0",
    date: "2026-12-16",
    title: "Un cube pour croiser les chiffres de tous les restaurants",
    highlights: [
      {
        text: "Administration ALTAIR › Base de données › Cube : choisissez deux axes (client, restaurant, mois, fournisseur, domaine…) et voyez l'activité, les achats en €, les relevés HACCP ou les heures planifiées, avec les totaux.",
        href: "/plateforme/base-de-donnees/cube",
      },
      { text: "Export Excel du tableau complet en un clic." },
    ],
  },
  {
    version: "0.492.0",
    date: "2026-12-16",
    title: "Vos fournisseurs prévenus quand leur facture est payée",
    highlights: [
      {
        text: "Quand une facture fournisseur est payée, dans Pennylane ou directement depuis la banque, ALTAIR envoie un e-mail au fournisseur avec la ou les factures réglées (numéro, date, montant, date du paiement).",
        href: "/finance/a-payer/fournisseurs-prevenus",
      },
      {
        text: "Un seul e-mail par facture, jamais deux. Plusieurs factures du même fournisseur payées ensemble partent dans un seul e-mail.",
      },
      {
        text: "Vous l'allumez en un clic, vous pouvez exclure un fournisseur, et le journal montre chaque envoi. Les factures déjà payées avant l'activation ne reçoivent rien.",
      },
    ],
  },
  {
    version: "0.491.0",
    date: "2026-12-16",
    title: "La base de données visible dans l'administration ALTAIR",
    highlights: [
      {
        text: "Administration ALTAIR › Base de données : carte des tables par domaine, fiche de chaque table, sources des données, qui a fait quoi et santé de la base, en lecture seule.",
        href: "/plateforme/base-de-donnees",
      },
      { text: "Les données personnelles n'y sont jamais affichées et chaque table ouverte est inscrite au journal." },
    ],
  },
  {
    version: "0.489.0",
    date: "2026-12-16",
    title: "Durées de conservation des données appliquées automatiquement",
    highlights: [
      {
        text: "Les données anciennes (anciens salariés, clients, candidats, réservations…) sont effacées ou anonymisées d'elles-mêmes quand leur durée de conservation est passée.",
        href: "/administration/donnees/conservation",
      },
      {
        text: "Vous êtes prévenu 30 jours avant ; une fiche peut être gardée plus longtemps avec une raison (litige, contrôle).",
      },
    ],
  },
  {
    version: "0.488.0",
    date: "2026-12-16",
    title: "Des vérifications plus complètes avant chaque mise à jour",
    highlights: [
      {
        text: "Les applications HACCP et POINTEUSE sont maintenant ouvertes automatiquement dans un téléphone Android simulé : elles doivent s'ouvrir sur leur module et afficher « Pas de connexion » sans internet.",
      },
      {
        text: "Chaque mise à jour mesure la part du logiciel vérifiée par des tests, et refuse de passer si elle recule.",
      },
    ],
  },
  {
    version: "0.485.0",
    date: "2026-12-15",
    title: "Un accueil pour les développeurs dans l'administration ALTAIR",
    highlights: [
      {
        text: "Administration ALTAIR › Développeurs : par où commencer, la note de qualité du code, la carte du code et toute la documentation, mesurées sur la version en ligne.",
        href: "/plateforme/developpeurs",
      },
      {
        text: "Documentation du projet remise à jour et rangée : un développeur qui arrive sait quoi lire et comment livrer.",
      },
    ],
  },
  {
    version: "0.483.0",
    date: "2026-12-15",
    title: "Écrans plus stables, erreurs mieux contenues",
    highlights: [
      {
        text: "Si un module rencontre une erreur, seul ce module affiche un message avec « Réessayer » et « Retour » : le menu et les autres modules restent utilisables.",
      },
      {
        text: "Formulaires, recherches et réglages gardés sur l'appareil se mettent à jour sans clignoter ni se recharger deux fois.",
      },
    ],
    fixes: ["127 points des écrans corrigés ; ALTAIR refuse désormais toute mise à jour qui en réintroduirait un."],
  },
  {
    version: "0.482.0",
    date: "2026-12-15",
    title: "Choisir son restaurant une seule fois",
    highlights: [
      {
        text: "Le bouton « Restaurant » est en haut à droite : le restaurant choisi vaut pour tous les modules, et aussi quand vous le changez dans une page.",
      },
      {
        text: "Sur une commande, un salarié ou un fournisseur ouverts, un fil « Module › Page » en haut montre où vous êtes et ramène en arrière.",
      },
      {
        text: "Structure et administration commence par un sommaire : sociétés, établissements, membres, journal, données, mon compte.",
      },
    ],
  },
  {
    version: "0.480.0",
    date: "2026-12-15",
    title: "Les pages de chaque module à gauche",
    highlights: [
      {
        text: "À l'ordinateur, les pages d'un module s'affichent dans le menu de gauche, sous la rubrique ouverte : plus d'onglets en haut des pages.",
      },
      { text: "Sur téléphone, un bouton au nom de la page ouvre la liste des pages du module." },
      {
        text: "Marketing tient en 7 rubriques : « Réseaux sociaux » regroupe Instagram, Facebook et WhatsApp, « Clients et newsletter » vos clients et vos envois.",
      },
      { text: "Les filtres d'une liste (« À recevoir », « En retard »…) sont des pastilles avec leur nombre." },
    ],
  },
  {
    version: "0.479.0",
    date: "2026-12-15",
    title: "Une navigation plus simple",
    highlights: [
      { text: "« Accueil » est maintenant dans le menu, et l'accueil montre vos modules à gauche." },
      {
        text: "Sur téléphone, un bouton au nom du module en cours ouvre la liste des modules : plus de noms coupés en haut.",
      },
      {
        text: "HACCP et Marketing ont leur propre barre en bas, comme RH, Achats et Finance ; « Plus » ouvre toujours le menu.",
      },
      { text: "Votre pastille en haut à droite ouvre Mon compte, Aide et Se déconnecter." },
    ],
  },
  {
    version: "0.477.0",
    date: "2026-12-15",
    title: "WhatsApp : annonces gratuites seulement",
    highlights: [
      {
        text: "WhatsApp n'envoie plus de messages payants : préparez votre annonce dans ALTAIR, elle s'ouvre dans votre application WhatsApp Business et vous l'envoyez gratuitement.",
        href: "/whatsapp",
      },
      { text: "Le bouton « Écrire sur WhatsApp » de votre page de réservation ne change pas." },
    ],
  },
  {
    version: "0.476.0",
    date: "2026-12-15",
    title: "Des pages qui restent rapides avec un an d'historique",
    highlights: [
      {
        text: "Planning, Commander, Commandes, Réceptions, Bénéfice et Mon argent ne relisent plus toute l'année : testé avec 20 restaurants et 400 salariés, la plupart des pages s'ouvrent en moins d'un quart de seconde.",
        href: "/planning",
      },
      {
        text: "Commandes affiche les 100 plus récentes ; « Voir toutes les commandes » ou la recherche montrent le reste.",
        href: "/achats/commandes",
      },
      {
        text: "Réceptions : une commande jamais reçue depuis plus de 60 jours est signalée avec un lien vers Commandes, au lieu d'encombrer la page.",
        href: "/achats/receptions",
      },
    ],
  },
  {
    version: "0.475.0",
    date: "2026-12-15",
    title: "Plus lisible, plus facile au doigt",
    highlights: [
      {
        text: "Plus aucun texte sous 12 px : les petites légendes, heures et montants sont plus faciles à lire, surtout sur ordinateur.",
      },
      {
        text: "Sur téléphone et tablette, boutons, champs et liens sont plus grands : moins de touches ratées en service.",
      },
      {
        text: "Vous pouvez de nouveau zoomer avec deux doigts sur le site. Les tablettes appairées et les applications gardent l'écran fixe.",
      },
      { text: "Planning : une pastille « ? » explique les compteurs sous chaque nom.", href: "/planning" },
    ],
    fixes: ["Tableaux larges utilisables au clavier, contrastes et libellés corrigés pour les lecteurs d'écran."],
  },
  {
    version: "0.473.0",
    date: "2026-12-15",
    title: "Bons de livraison mieux lus, fûts comptés en litres",
    highlights: [
      {
        text: "La lecture du bon de livraison distingue les unités : 500 g = 0,5 kg, 50 cl = 0,5 L, 2 sacs de 25 kg = 50 kg, 3 fûts de 30 L = 90 L.",
        href: "/achats/receptions",
      },
      {
        text: "Fiche d'un produit au fût (BIB, sac…) : « Compter en L » d'un geste, 3 fûts commandés = 90 L en stock et à la réception.",
        href: "/achats/mercuriales",
      },
      { text: "Un bon de livraison mal photographié se retire de la commande." },
    ],
  },
  {
    version: "0.472.0",
    date: "2026-12-15",
    title: "Achats : plus de rappels « à commander »",
    highlights: [
      {
        text: "L'accueil et Achats ne rappellent plus quels fournisseurs commander : vous savez quoi commander et quand. Les livraisons à recevoir restent affichées.",
        href: "/achats/accueil",
      },
      { text: "Plus de notification du matin « fournisseurs à commander aujourd'hui »." },
    ],
  },
  {
    version: "0.471.0",
    date: "2026-12-15",
    title: "Grand ménage du code, retours plus fiables",
    highlights: [
      {
        text: "Les retours après une connexion Google, Meta ou Canva et le bouton « Réserver » de Google ramènent toujours sur la bonne adresse d'ALTAIR.",
      },
      { text: "Le serveur d'ALTAIR est deux fois plus léger : mises à jour plus rapides." },
    ],
    fixes: ["Plus de 150 fonctions et 5 fichiers inutilisés retirés, sans effet sur vos écrans."],
  },
  {
    version: "0.468.0",
    date: "2026-12-15",
    title: "Finance plus rapide quand l'historique grandit",
    highlights: [
      {
        text: "Les pages Factures, À payer et Contrôle des commandes restent rapides même avec une année de commandes.",
        href: "/finance/factures",
      },
      { text: "À payer montre 50 factures par échéance, avec un lien pour voir tout le reste." },
    ],
  },
  {
    version: "0.463.0",
    date: "2026-12-15",
    title: "Code plus sûr, contrôlé à chaque mise à jour",
    highlights: [
      {
        text: "Avant chaque mise en ligne, ALTAIR vérifie maintenant ses propres règles d'écriture du code et que chaque action contrôle vos droits et votre restaurant.",
      },
      { text: "Le site et les applications utilisent la même version de Node.js, mise à jour plus longtemps." },
    ],
    fixes: ["77 morceaux de code inutiles retirés, sans effet sur vos écrans."],
  },
  {
    version: "0.462.0",
    date: "2026-12-15",
    title: "Qui a fait quoi, sur chaque fiche",
    highlights: [
      {
        text: "Sur une fiche salarié, fournisseur, commande, client, équipement ou devis : qui l'a créée, qui l'a modifiée, et son historique complet en un clic.",
        href: "/administration/journal",
      },
      {
        text: "Chaque nuit, ALTAIR vérifie que le journal d'audit n'a pas été touché, et vous prévient tout de suite sinon.",
        href: "/administration/journal",
      },
    ],
    fixes: ["Le compte technique d'une tablette est maintenant inscrit au journal."],
  },
  {
    version: "0.461.0",
    date: "2026-12-15",
    title: "Base de données rangée et homogène",
    highlights: [
      {
        text: "Chaque information a une seule forme dans la base : unités (kg, L, pièce…), types et sources tirés d'une liste fermée, heures en 09:05.",
      },
      {
        text: "E-mails, téléphones et SIRET sont rangés tout seuls par la base ; les téléphones restent affichés « 06 12 34 56 78 ».",
      },
      { text: "Liens entre tables indexés, montants en euros tous au même format, tables inutiles retirées." },
    ],
  },
  {
    version: "0.460.0",
    date: "2026-12-15",
    title: "Finance : l'essentiel en 10 secondes",
    highlights: [
      {
        text: "Sur téléphone, la barre du bas de Finance : Mon argent, Factures, À payer, Trésorerie.",
        href: "/finance/mon-argent",
      },
      {
        text: "Mon argent : bénéfice après impôt, « En bref » en quatre phrases, un jour par ligne sur téléphone.",
        href: "/finance/mon-argent",
      },
    ],
    fixes: [
      "Factures et Mon argent s'ouvrent plus vite.",
      "Plus de nombre de tickets faux quand la caisse envoie des ventes regroupées.",
    ],
  },
  {
    version: "0.459.0",
    date: "2026-12-15",
    title: "Finance : une seule vérité, sans import",
    highlights: [
      {
        text: "Une seule Trésorerie, lue dans Pennylane. Plus d'import de relevé quand Pennylane est relié.",
        href: "/banque",
      },
      {
        text: "Mon argent : food cost sur le CA nourriture, liquide sur le CA boissons, « moyenne » quand un coût est réparti.",
        href: "/finance/mon-argent",
      },
      {
        text: "Chiffres du comptable : comparaison sur les mêmes établissements, écart dit en une phrase.",
        href: "/finance/comptable",
      },
    ],
    fixes: ["Écrire dans Pennylane est réservé à la direction.", "Le total de Mon argent tombe juste au centime."],
  },
  {
    version: "0.458.0",
    date: "2026-12-15",
    title: "Finance : prêt pour votre vrai Pennylane",
    highlights: [
      { text: "Le nom de chaque fournisseur est lu dans Pennylane.", href: "/finance/factures" },
      {
        text: "Doublon : seulement le même numéro de facture. Contester ou refuser demande une confirmation.",
        href: "/finance/factures",
      },
      {
        text: "Connexion Pennylane : droits du jeton expliqués, première lecture en arrière-plan, rappel avant expiration.",
        href: "/banque/pennylane",
      },
    ],
    fixes: ["Les factures archivées dans Pennylane ne sont plus comptées ni à payer."],
  },
  {
    version: "0.457.0",
    date: "2026-12-15",
    title: "Finance : écrire dans Pennylane, sur un clic",
    highlights: [
      {
        text: "Factures : contester une facture en écart directement dans Pennylane, avec le motif.",
        href: "/finance/factures",
      },
      {
        text: "À payer : marquer une facture « payée hors Pennylane ». Toujours sur votre clic, jamais automatique.",
        href: "/finance/a-payer",
      },
    ],
  },
  {
    version: "0.456.0",
    date: "2026-12-15",
    title: "Finance : pertes, marketing et plats en euros",
    highlights: [
      { text: "Mon argent : les pertes par motif en euros, face à l'an dernier.", href: "/finance/mon-argent" },
      {
        text: "Le marketing face au chiffre d'affaires et aux tickets, et les plats à revoir après une hausse d'achat.",
        href: "/finance/mon-argent",
      },
    ],
  },
  {
    version: "0.455.0",
    date: "2026-12-15",
    title: "Finance : les chiffres du comptable",
    highlights: [
      {
        text: "Finance › Chiffres du comptable : la balance Pennylane lue à date, avec le chiffre d'affaires, l'EBE, le résultat avant impôt et le résultat net, face aux deux années précédentes.",
        href: "/finance/comptable",
      },
      {
        text: "Les soldes intermédiaires de gestion, et l'écart entre les chiffres du comptable et les estimations d'ALTAIR.",
        href: "/finance/comptable",
      },
    ],
  },
  {
    version: "0.454.0",
    date: "2026-12-15",
    title: "Finance : Mon argent sur un seul écran",
    highlights: [
      {
        text: "Finance › Mon argent : chiffre d'affaires, bénéfice avant impôt, marge, masse salariale, coût d'achat, food cost, liquide et pertes, en euros et en part du CA, face aux deux années précédentes.",
        href: "/finance/mon-argent",
      },
      { text: "En dessous, le détail par heure, jour, semaine ou mois.", href: "/finance/mon-argent" },
    ],
  },
  {
    version: "0.453.0",
    date: "2026-12-15",
    title: "Finance : ce qu'il faut payer",
    highlights: [
      {
        text: "Finance › À payer : vos factures fournisseurs par échéance (en retard, cette semaine, plus tard), avec le total bon à payer.",
        href: "/finance/a-payer",
      },
      {
        text: "Une facture en écart ou en doublon est mise « Ne pas payer » toute seule ; vous changez la décision en un clic. Le paiement se fait dans Pennylane.",
        href: "/finance/a-payer",
      },
    ],
  },
  {
    version: "0.452.0",
    date: "2026-12-14",
    title: "Achats sur téléphone : plus de photo cassée, prix au pack, écrans plus nets",
    highlights: [
      {
        text: "Un produit vendu par pack (« Coca cola 6×1.5L ») s'affiche et se commande au pack : 9,36 € le pack de 6, la bouteille en dessous.",
        href: "/achats/catalogue",
      },
      {
        text: "Commander sur téléphone : produits plus compacts, plus de produits visibles d'un coup, défilement plus fluide.",
        href: "/achats/catalogue",
      },
      {
        text: "Réception et inventaire : la barre du bas est alignée et « Tout est conforme » prend toute la largeur ; les boutons d'une fiche technique tiennent sur une ligne.",
        href: "/achats/receptions",
      },
    ],
    fixes: [
      "Photos de produits cassées (« ? ») sur iPhone : une photo qui ne s'affiche pas est remplacée par l'illustration du produit, et la photothèque est relue dès qu'elle change.",
    ],
  },
  {
    version: "0.451.0",
    date: "2026-12-15",
    title: "Finance : chaque facture reliée à sa commande",
    highlights: [
      {
        text: "Finance › Factures : chaque facture Pennylane reliée à sa commande, avec l'écart à récupérer, les factures sans commande et les doublons.",
        href: "/finance/factures",
      },
      {
        text: "Quand Pennylane ne donne pas les quantités, ALTAIR les lit dans la facture électronique ou le PDF, frais de port compris.",
        href: "/finance/factures",
      },
    ],
  },
  {
    version: "0.450.0",
    date: "2026-12-14",
    title: "Achats : commander comme d'habitude, un panier pour tout le restaurant",
    highlights: [
      {
        text: "Sans aucun réglage, Commander propose les quantités habituelles d'après les commandes des 8 dernières semaines, quand c'est le moment de recommander (« D'habitude : 2 cagettes »).",
        href: "/achats/catalogue",
      },
      {
        text: "Sur l'accueil Achats, « Comme d'habitude » remplit le panier avec la commande habituelle du fournisseur du jour, prête à relire et envoyer.",
        href: "/achats/accueil",
      },
      {
        text: "Un seul panier par restaurant : commencé sur la tablette, fini sur le téléphone du chef.",
        href: "/achats/catalogue",
      },
      {
        text: "Sans réseau, le panier, le comptage d'inventaire et la réception restent sur l'appareil et partent tout seuls au retour du réseau.",
        href: "/stocks/inventaires",
      },
      {
        text: "Le scan des codes-barres marche aussi sur iPhone et iPad (inventaire, traçabilité).",
        href: "/stocks/inventaires",
      },
    ],
  },
  {
    version: "0.449.0",
    date: "2026-12-14",
    title: "Marketing : Instagram et Facebook",
    highlights: [
      {
        text: "Instagram et Facebook ont leur place dans Marketing, juste sous Google. Un bouton relie votre page Facebook et votre compte Instagram en une fois.",
        href: "/instagram/connexion",
      },
      {
        text: "Publiez une photo, un carrousel ou une story à partir de vos photos, celles que vous utilisez déjà pour Google.",
        href: "/instagram/programmer",
      },
      {
        text: "« Publier seul » : ALTAIR publie vos photos au rythme choisi, sans jamais répéter la même avant d'avoir tout montré.",
        href: "/instagram/photos",
      },
      {
        text: "Modifiez votre page Facebook (à propos, téléphone, site, horaires) et suivez vues, portée et j'aime.",
        href: "/facebook/page",
      },
    ],
  },
  {
    version: "0.448.0",
    date: "2026-12-14",
    title: "Accueil « À faire » : l'important d'abord",
    highlights: [
      {
        text: "En vous connectant, l'accueil montre ce qu'il y a à faire dans vos modules, rangé en trois niveaux : Urgent (la loi ou de l'argent en jeu), Cette semaine, Quand vous avez le temps. Chaque tâche a son temps estimé et son bouton.",
        href: "/",
      },
      {
        text: "« J'ai 15 min, 30 min, 1 h » : seules les tâches les plus importantes qui tiennent dans ce temps restent affichées.",
        href: "/?temps=15",
      },
      {
        text: "Rien à cocher : une tâche disparaît d'elle-même dès que c'est fait. Quand tout est à jour : « Rien à faire ».",
        href: "/",
      },
      {
        text: "Mes modules devient une rangée de tuiles en bas, avec le nombre de tâches de chacun. La direction coche ses modules dans « Gérer mes modules ».",
        href: "/#gerer-modules",
      },
    ],
  },
  {
    version: "0.447.0",
    date: "2026-12-14",
    title: "Marketing : réservations Google, newsletter et WhatsApp",
    highlights: [
      {
        text: "Réservations Google : posez le bouton « Réserver une table » de votre fiche Google en un clic. Les réservations arrivent dans ALTAIR, avec le nombre de couverts de chaque jour.",
        href: "/reservations-google",
      },
      {
        text: "En réservant, le client peut cocher « Par e-mail » et « Par WhatsApp » pour recevoir vos nouvelles. Vous construisez votre fichier clients sans rien saisir.",
      },
      { text: "Newsletter : envoyez vos menus et événements par e-mail aux clients d'accord.", href: "/marketing" },
      {
        text: "WhatsApp : préparez une annonce (soirée jazz, menu de la Saint-Valentin) et envoyez-la gratuitement depuis votre WhatsApp, ou automatiquement depuis ALTAIR avec un plafond par mois.",
        href: "/whatsapp",
      },
    ],
  },
  {
    version: "0.446.0",
    date: "2026-12-14",
    title: "Planning : la météo de chaque jour",
    highlights: [
      {
        text: "Sous chaque jour du planning, une petite icône avec la température maxi et mini, à l'adresse de votre établissement : la météo réellement observée pour les jours passés, la prévision pour les 9 prochains jours. La pluie s'affiche en mm quand il pleut.",
        href: "/planning",
      },
      {
        text: "Gratuit et automatique : rien à régler, l'adresse de l'établissement suffit. Au survol, la source s'affiche (station Météo-France ou prévision MET Norway).",
      },
    ],
  },
  {
    version: "0.445.0",
    date: "2026-12-14",
    title: "Le module Finance revient, avec Pennylane",
    highlights: [
      {
        text: "Nouveau module Finance à cocher dans Mes modules : Pennylane, trésorerie, bénéfice et ventes, sans rien saisir.",
        href: "/",
      },
      {
        text: "Pennylane › « Ce que Pennylane envoie » : ALTAIR vérifie chaque donnée de votre Pennylane et vous dit en couleur ce qui arrive, ce qui manque et la case à cocher.",
        href: "/banque/pennylane",
      },
      {
        text: "Bénéfice plus simple : chaque carte montre l'an dernier et l'année d'avant avec l'évolution en couleur, « Comparer avec » est dans le filtre des dates et « En bref » tient en quatre phrases courtes.",
        href: "/finance/benefice",
      },
      { text: "Mes modules : les cinq modules tiennent sur une ligne.", href: "/" },
    ],
  },
  {
    version: "0.444.0",
    date: "2026-12-14",
    title: "Unité de stock jamais figée, et BIB, caisse, pack",
    highlights: [
      {
        text: "L'unité de stock d'un produit se change toujours, même s'il a déjà été commandé ou compté, même en kg ou en L. Les quantités et prix déjà enregistrés gardent leur nombre : la fiche le rappelle avant d'enregistrer.",
        href: "/achats/mercuriales",
      },
      { text: "Nouvelles unités de stock : BIB, caisse et pack.", href: "/stocks/produits/nouveau" },
    ],
  },
  {
    version: "0.443.0",
    date: "2026-12-14",
    title: "Site : l'icône de chaque application, slogan en haut de l'inscription",
    highlights: [
      {
        text: "Sur le site public, chaque application ALTAIR est présentée avec sa vraie icône, celle des boutiques, devant son nom.",
        href: "/decouvrir#applications",
      },
      {
        text: "Inscription et connexion sur ordinateur : « Tout voir. Tout comprendre. Tout anticiper. » s'affiche en haut, sous le logo, et reste visible pendant que vous remplissez le formulaire.",
        href: "/inscription",
      },
    ],
  },
  {
    version: "0.442.0",
    date: "2026-12-14",
    title: "Réception : on reçoit dans le conditionnement commandé",
    highlights: [
      {
        text: "Une ligne commandée en colis se reçoit en colis, au prix du colis : 3 colis commandés s'affichent « 3 colis », plus « 90 » unités. Le stock reste compté en unités.",
        href: "/achats/receptions",
      },
    ],
  },
  {
    version: "0.441.0",
    date: "2026-12-14",
    title: "Achats : le bon de commande se télécharge",
    highlights: [
      {
        text: "« Télécharger le bon de commande » enregistre le PDF sous son numéro, le fournisseur et la date de commande (par exemple BC-2026-0012-Metro-2026-12-14.pdf).",
        href: "/achats/commandes",
      },
    ],
    fixes: [
      "Le bon de commande ne s'ouvrait pas dans l'application Commande du téléphone : il s'ouvre maintenant dans le navigateur du téléphone, prêt à enregistrer ou partager.",
    ],
  },
  {
    version: "0.440.0",
    date: "2026-12-14",
    title: "Photothèque produits : ranger et lier plus de produits",
    highlights: [
      {
        text: "Administration ALTAIR › Photothèque : cochez une ou plusieurs photos pour les déplacer vers une autre catégorie ou les supprimer ; créez, renommez ou supprimez une catégorie ; ajoutez un produit avec sa photo.",
        href: "/plateforme/phototheque",
      },
      {
        text: "« Autres noms » sur chaque photo (patate pour pomme de terre) : la photo va aussi sur ces produits, dans tous les restaurants.",
      },
      {
        text: "« Produits sans photo » : les noms les plus fréquents encore sans photo dans les restaurants, avec « Photo » pour l'ajouter tout de suite.",
      },
    ],
    fixes: [
      "Rappel : un produit sans photo prend tout seul celle de la photothèque, même si la mercuriale était déjà importée ; la photo mise par le restaurant n'est jamais remplacée.",
    ],
  },
  {
    version: "0.439.0",
    date: "2026-12-14",
    title: "Site : les applications sur Google Play, bientôt sur l'App Store",
    highlights: [
      {
        text: "Le site public met en avant les 5 applications ALTAIR : disponibles sur Google Play (un lien par application), bientôt sur l'App Store. En haut de l'accueil, dans la partie Applications, dans le pied de page et dans les questions fréquentes.",
        href: "/decouvrir#applications",
      },
      { text: "Le jour où l'App Store publie les applications, un seul réglage rend ses boutons cliquables partout." },
    ],
  },
  {
    version: "0.438.0",
    date: "2026-12-14",
    title: "RH & Planning : le mois prêt, l'équipe en un fichier",
    highlights: [
      {
        text: "Fin de mois : quand tout est vérifié, un bandeau vert « Le mois est prêt » et un seul bouton pour l'Excel de la comptable.",
        href: "/rh/fin-de-mois",
      },
      {
        text: "Importer toute votre équipe depuis un fichier, contrats compris (poste, type, date d'entrée, heures, taux). Un modèle est prêt à remplir.",
        href: "/equipe/importer",
      },
      {
        text: "Planning du jour : le nombre de présents heure par heure, pour voir d'un coup d'œil un creux ou un trop-plein.",
        href: "/planning?vue=jour",
      },
      { text: "Document à signer : le salarié est aussi prévenu dans Mon planning." },
    ],
  },
  {
    version: "0.437.0",
    date: "2026-12-14",
    title: "Mercuriales et Fournisseurs : la recherche filtre à chaque lettre",
    highlights: [
      {
        text: "Dans Mercuriales et Fournisseurs, la recherche marche comme dans Commander : tapez « B », seuls les noms avec un mot en B restent ; « Bi », ceux avec un mot en Bi, et ainsi de suite. Plus besoin d'Entrée.",
        href: "/achats/mercuriales",
      },
    ],
  },
  {
    version: "0.436.0",
    date: "2026-12-14",
    title: "RH & Planning : moins de saisie",
    highlights: [
      {
        text: "Embaucher en 8 champs : le salarié reçoit son accès et complète lui-même sa fiche (naissance, adresse, sécurité sociale, IBAN). Vous êtes prévenu pour vérifier.",
        href: "/equipe/nouveau",
      },
      {
        text: "Fin de mois : les journées pointées comme prévu se valident d'un seul bouton.",
        href: "/rh/fin-de-mois",
      },
      {
        text: "Oubli de pointage : un quart d'heure après le début du shift, le salarié et le responsable sont prévenus.",
      },
      {
        text: "Mon planning reste lisible sans réseau, et « Mes heures » montre les heures prévues au contrat avant la publication.",
        href: "/mon-planning",
      },
    ],
  },
  {
    version: "0.435.0",
    date: "2026-12-14",
    title: "HACCP : « Tout est fait », dossier complet, code-barres",
    highlights: [
      {
        text: "Quand rien n'est à faire tout de suite, la tablette affiche un grand écran vert avec l'heure de la prochaine tâche ; « Tout est fait » en fin de journée.",
        href: "/haccp",
      },
      {
        text: "Le dossier de contrôle montre la formation hygiène et les règles signées de l'équipe ; le plan de maîtrise sanitaire porte un QR code de vérification.",
        href: "/haccp/dossier",
      },
      { text: "Traçabilité : « Scanner » le code-barres retrouve le produit tout seul." },
      {
        text: "Plats témoins cachés par défaut : à activer dans Heures et jours si vous faites traiteur ou banquets.",
        href: "/haccp/heures",
      },
    ],
  },
  {
    version: "0.434.0",
    date: "2026-12-14",
    title: "RH & Planning : plus court, plus clair",
    highlights: [
      { text: "Sur téléphone, la barre du bas du module montre Planning, Pointeuse, Équipe et RH.", href: "/planning" },
      { text: "Le planning montre plus de salariés par écran, et la semaine entière sur tablette." },
      {
        text: "Plus aucun code PIN : la page s'appelle « Réglages de la borne », et la borne s'ouvre en plein écran.",
        href: "/pointeuse/reglages",
      },
      {
        text: "RH : 5 onglets au lieu de 13 ; les choix de restaurant, de mois ou de jour s'appliquent tout seuls.",
        href: "/rh",
      },
      {
        text: "Fiche salarié plus courte sur téléphone, équipe choisie dans une liste, émargement avec photos au lieu de sabliers.",
      },
    ],
  },
  {
    version: "0.433.0",
    date: "2026-12-14",
    title: "Achats plus simple : menu court, « À faire maintenant », réception en un geste",
    highlights: [
      {
        text: "Le menu Achats d'un restaurant passe à 6 entrées (Accueil, Commander, Réceptions, Inventaire, Recettes, Fournisseurs et prix, Suivi) ; les pages voisines sont en onglets en haut.",
        href: "/achats/accueil",
      },
      {
        text: "L'accueil Achats montre d'abord « À faire maintenant » : les fournisseurs à commander avant leur heure limite et les livraisons à recevoir.",
        href: "/achats/accueil",
      },
      {
        text: "Réception : elle est en haut de la commande. Si tout est bon, un seul bouton « Tout est conforme » ; on ne touche un produit que s'il y a un écart.",
        href: "/achats/receptions",
      },
      {
        text: "Commander sur téléphone : les produits apparaissent plus haut, les filtres s'appliquent tout seuls (plus de bouton « Afficher »).",
        href: "/achats/catalogue",
      },
      {
        text: "Fiche technique : elle s'ouvre en lecture (coût par portion, food cost, prix minimum conseillé) ; « Modifier » ouvre une page à part.",
        href: "/menus",
      },
      {
        text: "Inventaire : la zone se choisit une fois en haut (« Je compte dans… ») ; plus d'écart affiché contre un stock théorique inconnu.",
        href: "/stocks/inventaires",
      },
      {
        text: "Planning fournisseurs sur téléphone : un fournisseur par ligne avec ses jours de livraison ; on touche pour le modifier.",
        href: "/fournisseurs?vue=planning",
      },
    ],
    fixes: [
      "Sur ordinateur, l'accueil Achats n'affiche plus le menu HACCP.",
      "Commande envoyée : plus d'alerte orange « pas encore confirmée » ; la TVA manquante n'est montrée qu'aux responsables.",
      "Un seul bouton « Bon de commande PDF » sur la commande.",
      "Tablette : le nom « Tablette Tablette… » ne se répète plus ; pastilles d'état des réceptions en couleurs pleines.",
      "Import de tarifs : plus de débordement sur téléphone.",
    ],
  },
  {
    version: "0.432.0",
    date: "2026-12-14",
    title: "HACCP : encore moins de saisie",
    highlights: [
      {
        text: "Chaque tâche a son heure : sans heure réglée, le nettoyage et les listes sont dus avant 15 h (réglable), l'ouverture avant 11 h.",
        href: "/haccp/heures",
      },
      {
        text: "Plus de réseau ? Le nettoyage et les listes de contrôle se valident quand même : ALTAIR les envoie dès que le réseau revient.",
      },
      {
        text: "Photo de l'étiquette : le lot et la DLC se remplissent tout seuls, il suffit de vérifier.",
        href: "/haccp/tracabilite?mode=detaillee",
      },
      { text: "Chaque lundi matin, un e-mail court : ce qui a été fait la semaine dernière et les jours incomplets." },
    ],
  },
  {
    version: "0.431.0",
    date: "2026-12-14",
    title: "HACCP plus court et plus clair",
    highlights: [
      {
        text: "L'accueil HACCP tient en un coup d'œil : ce qu'il faut faire maintenant, 6 tuiles aux couleurs franches, le reste dans « Plus ».",
        href: "/haccp",
      },
      {
        text: "Jours de fermeture à régler dans Heures et jours ; un jour exceptionnel, touchez « On est ouvert ».",
        href: "/haccp/heures",
      },
      {
        text: "Le nettoyage compte pareil sur la tuile et dans la liste. Le choix du restaurant s'applique tout seul.",
      },
      { text: "Tablette : onglets Accueil, Historique, Suivi, Plus ; gros boutons partout." },
    ],
  },
  {
    version: "0.430.0",
    date: "2026-12-14",
    title: "Mes notes partout : vos pages retrouvées toutes seules",
    highlights: [
      {
        text: "ALTAIR retrouve votre page TheFork, Facebook… grâce à votre fiche Google : un clic sur « C'est ma page ».",
        href: "/reputation/partout",
      },
      {
        text: "Sinon, « Trouver ma page » cherche avec le nom et l'adresse de votre fiche : collez le lien, le lien d'avis du QR code se remplit tout seul.",
      },
      { text: "Uber Eats et Deliveroo retirés de la page." },
    ],
  },
  {
    version: "0.429.0",
    date: "2026-12-14",
    title: "Planning fournisseurs : cas particulier écrit sur place, franco en bouteilles ou en litres",
    highlights: [
      {
        text: "Dans Fournisseurs, Le planning, la colonne « Cas particulier » s'écrit directement dans le tableau : tapez, puis Entrée ou cliquez ailleurs, c'est enregistré sur la fiche du fournisseur. Échap annule.",
        href: "/fournisseurs?vue=planning",
      },
      {
        text: "Le franco d'un fournisseur se règle en € HT, en bouteilles ou en litres (planning et fiche fournisseur).",
      },
      {
        text: "Au panier et sur le bon de commande, le franco est compté dans cette unité (bouteilles, ou litres d'après la contenance des produits) ; une commande sous le franco ne part pas.",
        href: "/achats/catalogue",
      },
    ],
  },
  {
    version: "0.428.0",
    date: "2026-12-14",
    title: "Surveillance du site plus fiable",
    highlights: [
      {
        text: "Le serveur vérifie lui-même toutes les 5 minutes que altair.paris répond, et prévient Healthchecks : plus de fausses alertes « altair-site ».",
      },
    ],
  },
  {
    version: "0.427.0",
    date: "2026-12-14",
    title: "Importer une mercuriale depuis Mercuriales",
    highlights: [
      {
        text: "Mercuriales › Importer : Excel, photo ou PDF, le fournisseur est reconnu tout seul (ou choisi dans la liste), puis vous vérifiez avant d'appliquer.",
        href: "/achats/mercuriales/importer",
      },
      { text: "Import d'une mercuriale ou de fournisseurs : boutons « Tout cocher » et « Tout décocher »." },
    ],
  },
  {
    version: "0.426.0",
    date: "2026-12-13",
    title: "HACCP : photos en rafale, on voit et on retire avant d'enregistrer",
    highlights: [
      {
        text: "Traçabilité en rafale : chaque photo prise s'affiche aussitôt en vignette. Touchez la croix pour retirer une photo ratée, puis « Enregistrer » crée une étiquette par photo.",
        href: "/haccp/tracabilite?mode=rafale",
      },
      {
        text: "Rien n'est enregistré avant d'appuyer sur « Enregistrer » : quitter la page avec des photos en attente demande confirmation.",
      },
      { text: "Nettoyage : la croix pour retirer la photo d'une tâche est plus facile à toucher." },
    ],
  },
  {
    version: "0.425.0",
    date: "2026-12-13",
    title: "Achats : cocher plusieurs références fournisseurs et agir en une fois",
    highlights: [
      {
        text: "Mercuriales › Références fournisseurs : bouton « Sélectionner », puis cochez les lignes (ou « Tout cocher », sur la page ou sur toutes les pages).",
        href: "/achats/mercuriales?vue=references",
      },
      {
        text: "Une barre en bas : masquer ou réafficher dans Commandes, changer de catégorie, changer de type (boissons, alimentaire, ménager, autre) ou supprimer, avec confirmation. Les commandes et factures passées restent intactes.",
      },
    ],
  },
  {
    version: "0.424.0",
    date: "2026-12-13",
    title: "Adresses proposées dans les fiches société et établissement",
    highlights: [
      {
        text: "Fiche établissement : tapez le début de l'adresse, touchez la bonne, le code postal et la ville se remplissent seuls.",
        href: "/administration",
      },
      { text: "Fiche société : le siège social se choisit de la même façon, en une ligne complète." },
      { text: "Même recherche dans Mentions employeur. La saisie à la main reste possible." },
    ],
  },
  {
    version: "0.423.0",
    date: "2026-12-13",
    title: "Plus simple : notifications, direction, bulles « ? »",
    highlights: [
      {
        text: "Notifications : une ligne par sujet, le détail dans une bulle « ? ». Modèles : une ligne par notification, « Modifier » pour ouvrir.",
        href: "/notifications/preferences",
      },
      { text: "Notifications : « Tout supprimer » vide la liste en un clic.", href: "/notifications" },
      {
        text: "Membres : « Lui transférer la direction » donne le compte à un autre membre en un clic ; vous restez administrateur.",
        href: "/administration",
      },
      {
        text: "Planning et paie : une bulle « ? » explique chaque règle (48 h, repos de 11 h, pause, heures sup.) en une phrase, avec sa source officielle.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.422.0",
    date: "2026-12-13",
    title: "Planning : valider un shift en un clic",
    highlights: [
      {
        text: "Grille de la semaine : dans la petite fenêtre d'un shift, un bouton vert « Valider le shift » à côté d'Enregistrer. Plus besoin de passer par « Plus d'options » : le shift est validé avec ses horaires (et les repas cochés), la coche verte apparaît.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.421.0",
    date: "2026-12-13",
    title: "Site plus robuste : relance automatique en cas de blocage",
    highlights: [
      {
        text: "Correction de la mise en ligne qui avait bloqué le serveur le 13 décembre au soir (contrôle de la clé des notifications des applis).",
      },
      {
        text: "Si ALTAIR se bloque malgré tout, le serveur le relance tout seul en 3 à 5 minutes, sans redémarrage depuis OVH.",
      },
      {
        text: "L'application dispose de plus de mémoire, et le contrôle du site toutes les 10 minutes tourne maintenant tout seul.",
      },
    ],
  },
  {
    version: "0.420.0",
    date: "2026-12-13",
    title: "Achats : bon prix du colis pour les anciens produits, recherche plus rapide",
    highlights: [
      {
        text: "Commander : un produit dont le colis était déjà réglé sur la fiche (ex. Caisse de 20) affiche bien le prix du colis, même si l'offre portait un nom comme « x20 ».",
      },
      {
        text: "Commander : la recherche garde seulement les produits dont un mot commence par ce que vous tapez (B → Beurre, Benedetto…), ceux qui commencent par vos lettres en premier.",
      },
    ],
  },
  {
    version: "0.419.0",
    date: "2026-12-13",
    title: "Achats : le bouton Catégories revient dans Mercuriales",
    highlights: [
      {
        text: "Mercuriales : un bouton « Catégories » en tête des pastilles, toujours visible, même avec une seule catégorie ou un fournisseur choisi : ajouter, déplacer, renommer, supprimer, changer l'icône ou l'image.",
        href: "/achats/mercuriales/categories",
      },
      {
        text: "Nouvelles catégories proposées en un clic : « Vins et champagne » et « Consommables », chacune avec son icône.",
        href: "/achats/mercuriales/categories",
      },
    ],
  },
  {
    version: "0.418.0",
    date: "2026-12-13",
    title: "RH : planning plus sûr, contrats et registre complétés",
    highlights: [
      {
        text: "Le planning signale les règles de loi : mineurs (horaires, nuit, pauses, repos), pause de 20 min dès 6 h, 1er mai payé double, 46 h en moyenne sur 12 semaines, travail de nuit. Ce sont des alertes, rien n'est bloqué.",
        href: "/planning",
      },
      { text: "Sur téléphone, le planning s'ouvre sur la journée, en cartes simples par équipe.", href: "/planning" },
      { text: "Le comptable voit la fin de mois (lecture seule).", href: "/rh/fin-de-mois" },
      {
        text: "Contrats : répartition des heures pour un temps partiel, retraite complémentaire dans les CDD, clause caméras retirée si vous n'en avez pas.",
      },
      {
        text: "Contrats réécrits conformes au droit français et à la convention HCR (données personnelles, sanctions, mutuelle des extras), y compris les modèles Word.",
      },
      { text: "Registre du personnel : les stagiaires ont leur partie à part, avec tuteur et lieu." },
      {
        text: "Affichage obligatoire : « Imprimer en A4 » puis « C'est au mur », avec la date de pose.",
        href: "/rh/affichages",
      },
    ],
  },
  {
    version: "0.417.0",
    date: "2026-12-13",
    title: "Achats : le prix du colis dans le panier",
    highlights: [
      {
        text: "Fiche produit › Offres fournisseurs : choisissez si le prix est à l'unité ou au colis, et indiquez le conditionnement (x20, x6…). ALTAIR le propose quand il est écrit dans le nom (« 50clx20 »).",
      },
      {
        text: "Le panier, le bon de commande, les totaux et le franco prennent le prix du colis (prix à l'unité × conditionnement), jamais multiplié deux fois si le prix est déjà au colis.",
      },
      { text: "Une nouvelle mercuriale à l'unité garde le conditionnement que vous avez saisi." },
      {
        text: "Fiche produit : une mauvaise unité de comptage se corrige même sur un produit déjà commandé (ex. bouteille → fût), sans changer les quantités.",
      },
    ],
  },
  {
    version: "0.416.0",
    date: "2026-12-13",
    title: "Mes données : tout télécharger, fermer son compte",
    highlights: [
      {
        text: "Administration › Mes données : un bouton télécharge toutes vos données, photos et documents compris (ZIP).",
        href: "/administration",
      },
      {
        text: "Fermer mon compte : vous le faites seul ; le compte reste ouvert 30 jours, annulable, puis tout est effacé.",
        href: "/administration/fermer",
      },
      { text: "Avant de supprimer un établissement ou une société, ALTAIR vous fait d'abord télécharger l'archive." },
    ],
  },
  {
    version: "0.415.0",
    date: "2026-12-13",
    title: "Hébergement plus fiable",
    highlights: [
      {
        text: "Une nouvelle version ne part en ligne que si tous les parcours de test passent, y compris dans un vrai navigateur.",
      },
      { text: "Le site peut être surveillé de l'extérieur toutes les 10 minutes, avec un e-mail en cas de panne." },
      {
        text: "Les tâches automatiques des modules masqués sont mises en pause ; elles reprennent quand le module revient.",
      },
    ],
  },
  {
    version: "0.414.0",
    date: "2026-12-13",
    title: "Applications des stores : altair.paris et notifications sur le téléphone",
    highlights: [
      {
        text: "La prochaine version des 5 applications (HACCP, Planning, Marketing, Pointeuse, Commande) ouvre directement altair.paris. Après la mise à jour, il faut se reconnecter une fois (et réappairer une fois un appareil partagé).",
      },
      {
        text: "Notifications sur le téléphone, même application fermée : relevé HACCP en retard, planning modifié et tous les sujets que vous choisissez. L'application les propose une fois ; touchez une notification pour ouvrir la bonne page.",
        href: "/notifications/preferences",
      },
      {
        text: "La page « Pas de connexion » qui s'affichait parfois sur iPhone alors qu'internet marchait disparaît avec cette nouvelle version.",
      },
    ],
  },
  {
    version: "0.413.0",
    date: "2026-12-13",
    title: "Achats plus simple au démarrage, Affichage plus léger sur téléphone",
    highlights: [
      {
        text: "Achats : une carte « Démarrer » guide vos 3 premiers pas (fournisseurs, prix, 1re commande).",
        href: "/achats/accueil",
      },
      {
        text: "La mercuriale d'un fournisseur peut être une simple photo ou un PDF : ALTAIR lit les prix, vous vérifiez avant d'appliquer.",
      },
      { text: "Sur téléphone, l'accueil Achats tient dans l'écran et la barre du bas affiche ses libellés en entier." },
      {
        text: "Tableau de bord des achats : il est indiqué qu'il est calculé sur les commandes reçues.",
        href: "/achats/tableau-de-bord",
      },
      { text: "Affichage sur téléphone : une famille de modèles à la fois, moins de texte." },
    ],
  },
  {
    version: "0.412.0",
    date: "2026-12-13",
    title: "Pointeuse : photo au choix, textes juridiques finaux",
    highlights: [
      {
        text: "Pointeuse › Codes PIN : choisissez la photo à la borne (jamais, au hasard ou à chaque pointage). Par défaut « au hasard », comme le conseille la CNIL. La signature reste à chaque pointage.",
        href: "/pointeuse/codes",
      },
      {
        text: "Nouvelle page Mentions légales, conditions d'utilisation et confidentialité finales, et contrat de sous-traitance des données accepté à l'inscription.",
        href: "/mentions-legales",
      },
      { text: "Les mots de passe trop faciles (123456, azerty, motdepasse…) sont refusés." },
    ],
    fixes: [
      "Référencement : le conseil « adresse » ouvre la fiche de l'établissement (au lieu d'une page introuvable).",
      "Avis et actualités d'un autre établissement : « Page introuvable » au lieu d'une erreur.",
      "Inscription : message clair si le serveur n'a pas de clé de chiffrement.",
    ],
  },
  {
    version: "0.411.0",
    date: "2026-12-13",
    title: "HACCP : plus simple sur téléphone",
    highlights: [
      {
        text: "Sur téléphone, l'accueil HACCP montre la tâche du moment et les modules. Le reste est sous « Autres contrôles ».",
        href: "/haccp",
      },
      { text: "Nouveau compte : une liste « Pour démarrer » en 5 étapes, cochées toutes seules.", href: "/haccp" },
      { text: "Formation hygiène : « Obligation remplie » dès qu'une personne est formée.", href: "/haccp/personnel" },
    ],
    fixes: ["Traçabilité : boutons plus grands sur téléphone."],
  },
  {
    version: "0.410.0",
    date: "2026-12-13",
    title: "HACCP : photos d'étiquettes gardées 6 mois",
    highlights: [
      {
        text: "Les photos d'étiquettes de traçabilité sont gardées 6 mois, puis effacées automatiquement.",
        href: "/haccp/tracabilite",
      },
      { text: "Le texte reste : produit, lot, DLC, fournisseur, qui et quand." },
    ],
  },
  {
    version: "0.409.0",
    date: "2026-12-13",
    title: "Affichage obligatoire rempli tout seul",
    highlights: [
      {
        text: "RH › Affichage obligatoire : la liste officielle des affiches dues à vos salariés, remplies toutes seules (inspection du travail, médecine du travail, horaires, convention, congés, égalité, harcèlement…).",
        href: "/rh/affichages",
      },
      {
        text: "Chaque affiche indique ses articles de loi et si elle doit être au mur. CSE et règlement intérieur n'apparaissent que si votre effectif les demande.",
      },
      {
        text: "Un seul encadré « À compléter » pour ce qu'ALTAIR ne peut pas trouver, puis « Tout imprimer ». Vos salariés les lisent aussi dans leur application.",
      },
    ],
  },
  {
    version: "0.408.0",
    date: "2026-12-13",
    title: "Objectifs du planning : tapez le CA et le %, le reste se remplit",
    highlights: [
      {
        text: "RH › Objectifs : tapez le CA HT visé (semaine, mois) et la masse salariale max en %. Le coût max, les heures max et la productivité se remplissent tout seuls.",
        href: "/rh/objectifs",
      },
      {
        text: "Les heures sont calculées avec le coût horaire moyen de votre équipe, charges comprises. Chaque case reste modifiable.",
      },
      {
        text: "Sans CA tapé dans le planning, le CA visé de la semaine sert de ventes prévues, réparties par jour.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.407.0",
    date: "2026-12-13",
    title: "Achats : le tableau de bord de vos dépenses",
    highlights: [
      {
        text: "Nouveau Tableau de bord dans Achats : ce que vous avez reçu de vos fournisseurs cette semaine et ce mois, comparé à la semaine d'avant et à l'an dernier, plus le cumul depuis le 1er janvier.",
        href: "/achats/tableau-de-bord",
      },
      {
        text: "Où va l'argent ce mois-ci : par fournisseur, par famille de produits, et les 10 produits qui coûtent le plus, chacun comparé au même mois l'an dernier.",
      },
      { text: "Douze mois d'achats en un coup d'œil, et le montant des commandes envoyées pas encore livrées." },
      {
        text: "Les chiffres viennent des réceptions validées dans ALTAIR (quantités et prix réellement livrés). Sans réception, rien n'est inventé : « Donnée manquante ».",
      },
    ],
  },
  {
    version: "0.406.0",
    date: "2026-12-13",
    title: "Prêt pour 18 restaurants",
    highlights: [
      { text: "Le site tient le plein service de 18 restaurants en même temps (test de charge)." },
      { text: "Le planning s'affiche plus vite, même en plein rush." },
      { text: "Les photos d'étiquettes HACCP sont 3 fois plus légères, toujours lisibles." },
      { text: "Sauvegardes mieux rangées : le serveur ne se remplit plus." },
    ],
  },
  {
    version: "0.405.0",
    date: "2026-12-13",
    title: "Ma charte : votre logo, vos couleurs, vos polices partout",
    highlights: [
      {
        text: "Ma charte : ajoutez votre logo, ALTAIR prend ses couleurs tout seul. Choisissez la police des titres et des textes.",
      },
      {
        text: "Chaque nouvelle affiche et chaque modèle sortent à vos couleurs, avec votre logo. Un bouton « Ma charte » remet une affiche à vos couleurs.",
      },
      {
        text: "Tous les formats : la même affiche en story, carré, portrait, Facebook, Google, A4 et chevalet A6. « Vers Google » la range dans vos photos d'actualités.",
      },
      {
        text: "Vos photos sont retouchées automatiquement (lumière, couleurs, netteté), sans effet filtre. « Photo d'origine » la remet.",
      },
      { text: "Ma carte : les couleurs de votre charte en pastilles, un clic pour les poser." },
    ],
  },
  {
    version: "0.404.0",
    date: "2026-12-13",
    title: "Ma carte : vos cartes de l'année, toutes seules au bon moment",
    highlights: [
      {
        text: "Donnez des dates à chaque carte (Été, Hiver, Saint-Valentin… en une touche) : la carte du jour change toute seule.",
      },
      { text: "Un seul QR code pour vos tables, imprimé une fois : il montre toujours la carte du jour." },
      { text: "« Sur Google » : votre carte et vos prix partent sur votre fiche Google, puis à chaque changement." },
      {
        text: "Prix : hausse ou baisse sur une seule rubrique (ex. +3 % sur les desserts), et l'historique des derniers prix changés.",
      },
      { text: "Une carte choisie dans le calendrier marketing passe avant les dates pendant l'événement." },
    ],
  },
  {
    version: "0.403.0",
    date: "2026-12-13",
    title: "RH : la fin de mois pour la comptable, au même endroit",
    highlights: [
      {
        text: "Nouvel onglet RH › Fin de mois : heures, heures sup, repas, absences, entrées et sorties, acomptes, primes, transport et mutuelle de chaque salarié, sur une seule page et en Excel.",
        href: "/rh/fin-de-mois",
      },
      {
        text: "Un contrôle avant l'envoi montre ce qui manque (heures non confirmées, DPAE, arrêts à joindre, sorties du mois), sans rien bloquer.",
      },
      {
        text: "Après l'envoi à la comptable, ALTAIR garde la version envoyée et vous montre toute correction faite ensuite.",
      },
    ],
  },
  {
    version: "0.402.0",
    date: "2026-12-13",
    title: "Marketing : le calendrier qui prépare tout seul",
    highlights: [
      {
        text: "Nouveau : Marketing › Calendrier. Choisissez un type (match, karaoké, brunch, Saint-Valentin, fête des mères…) et une date, c'est tout.",
      },
      {
        text: "Quelques jours avant, ALTAIR prépare l'affiche à imprimer, l'image Instagram avec sa légende prête à copier et l'actualité Google de l'événement.",
      },
      {
        text: "Bouton « Automatique » : les moments de l'année (Noël, Saint-Valentin, fête des mères…) s'ajoutent tout seuls.",
      },
      { text: "Une carte peut être choisie pour la durée de l'événement." },
    ],
  },
  {
    version: "0.401.0",
    date: "2026-12-13",
    title: "Achats : budgets cuisine, bar, salle et entretien",
    highlights: [
      {
        text: "Chaque commande a son poste (cuisine, bar, salle, entretien), trouvé tout seul d'après les produits. Un geste pour le changer.",
        href: "/achats/catalogue",
      },
      {
        text: "Budget de la semaine par poste : la jauge s'affiche pendant la commande, dans le panier et l'appli COMMANDE.",
        href: "/achats/budgets",
      },
      {
        text: "Budget dépassé : la commande attend un responsable. « Valider » l'envoie au fournisseur, « Refuser » la renvoie en brouillon.",
        href: "/achats/accueil",
      },
    ],
  },
  {
    version: "0.400.0",
    date: "2026-12-13",
    title: "Bulletins de paie : un seul dépôt pour toute l'équipe",
    highlights: [
      {
        text: "RH › Bulletins de paie : déposez le PDF du cabinet, chaque salarié reçoit le sien dans son application.",
        href: "/rh/bulletins",
      },
      { text: "Pages non reconnues : choisissez le salarié dans la liste." },
      { text: "Suivi du mois : bulletin déposé, manquant, lu par le salarié." },
    ],
  },
  {
    version: "0.399.0",
    date: "2026-12-13",
    title: "HACCP : décongélation et thermomètres vérifiés chaque mois",
    highlights: [
      {
        text: "Décongélation : touchez le produit surgelé et votre prénom, l'étiquette sort avec sa date limite (J+n) et « ne jamais recongeler ». Le registre de décongélation se remplit tout seul.",
        href: "/haccp/decongelation",
      },
      {
        text: "Thermomètres : une fois par mois, 3 minutes dans l'eau glacée, tapez la valeur lue. Entre −1 et +1 °C il est fiable ; sinon ALTAIR demande ce que vous en avez fait. Les responsables reçoivent un rappel quand un thermomètre n'a pas été vérifié depuis un mois.",
        href: "/haccp/thermometres",
      },
      {
        text: "Produits entamés : si la date de l'emballage est une DDM (« de préférence avant »), l'étiquette le dit, au lieu de « DLC secondaire ».",
      },
      { text: "Le dossier HACCP en PDF contient maintenant les décongélations et les vérifications des thermomètres." },
    ],
  },
  {
    version: "0.398.0",
    date: "2026-12-13",
    title: "Marketing : votre restaurant visible partout",
    highlights: [
      {
        text: "Nouvel onglet « Visible partout » dans Marketing › Google : la liste de la semaine pour être mieux trouvé, tirée de ce que les clients tapent sur Google.",
        href: "/referencement/partout",
      },
      {
        text: "Mêmes infos partout : votre fiche Google est comparée toute seule (nom, adresse, téléphone, site, horaires). Pour TheFork, Tripadvisor, Apple Plans… un bouton « Identique » ou « Différent ».",
      },
      {
        text: "Ma page restaurant : une page à vous, trouvée sur Google, avec la carte en ligne, les horaires, l'itinéraire et le bouton Réserver, à jour toute seule. Un bouton pour la mettre en ligne.",
      },
    ],
  },
  {
    version: "0.397.0",
    date: "2026-12-13",
    title: "Achats : hausses de prix et négociation",
    highlights: [
      {
        text: "Nouvelle page « Hausses de prix » : ce que chaque hausse vous coûte sur un an, les plats dont la marge baisse et un fournisseur moins cher s'il existe.",
        href: "/achats/prix/hausses",
      },
      {
        text: "Un e-mail de négociation est prêt pour chaque hausse : vous le relisez et l'envoyez vous-même, ALTAIR n'envoie rien.",
      },
    ],
  },
  {
    version: "0.396.0",
    date: "2026-12-13",
    title: "Mes notes partout",
    highlights: [
      {
        text: "Toutes vos notes sur une page : Google, Tripadvisor, TheFork, Facebook, Yelp, Uber Eats, Deliveroo. Google se met à jour tout seul.",
        href: "/reputation/partout",
      },
      {
        text: "Un bouton ouvre chaque plateforme pour répondre ; collez un avis reçu ailleurs, la réponse est prête à copier.",
      },
      { text: "Le QR code d'avis envoie le client là où vous avez le moins d'avis.", href: "/reputation/lien" },
    ],
  },
  {
    version: "0.395.0",
    date: "2026-12-13",
    title: "Mon planning : mes heures, ma bande d'heures, mes congés",
    highlights: [
      {
        text: "Nouvel onglet « Heures » dans l'application salarié : heures du mois en direct, compteur de bande d'heures et congés disponibles.",
        href: "/mon-planning/heures",
      },
      { text: "En haut du planning, trois chiffres d'un coup d'œil : heures du mois, bande d'heures, congés." },
      {
        text: "Horaires changés après publication : le salarié concerné est prévenu tout seul (notification et e-mail), une fois, et le jour est marqué « Modifié ».",
      },
    ],
  },
  {
    version: "0.394.0",
    date: "2026-12-13",
    title: "RH : dossier prêt pour un contrôle URSSAF",
    highlights: [
      {
        text: "RH › Contrôle URSSAF : choisissez URSSAF ou Inspection du travail et la période, ALTAIR montre ce qui manque (DPAE, contrat signé, planning signé, pointages, titre de séjour, visite médicale) avec un bouton « Corriger ».",
        href: "/rh/controle",
      },
      {
        text: "« Télécharger le dossier » : registre du personnel, accusés DPAE, contrats signés, feuilles de présence, titres de travail et affiches, dans un seul fichier.",
      },
      {
        text: "Lien et QR code pour le contrôleur, en lecture seule, valable 1 h à 3 jours, à couper quand vous voulez. Il ne voit jamais les bulletins de paie ni votre liste « À faire ».",
      },
      {
        text: "RH › Affichage obligatoire : les affiches pour les salariés, préremplies, à imprimer en un clic. Chaque salarié les lit aussi dans son application (Documents).",
        href: "/rh/affichages",
      },
    ],
  },
  {
    version: "0.393.0",
    date: "2026-12-13",
    title: "Inventaire par zone et ratio matière",
    highlights: [
      {
        text: "Inventaire zone par zone : chambre froide, congélateur, réserve, bar, cave. Une pastille par zone avec ce qui reste à compter ; un produit sans zone se range en un geste.",
        href: "/stocks/inventaires",
      },
      {
        text: "Plusieurs personnes peuvent compter en même temps, chacune sa zone, sans effacer le comptage des autres.",
      },
      {
        text: "Nouvelle page « Ratio matière » : valeur du stock par zone, ce que la cuisine et le bar ont consommé, ce que les fiches prévoyaient, et le ratio sur le chiffre d'affaires. Tant que la caisse n'est pas branchée, le chiffre d'affaires reste « Donnée manquante ».",
        href: "/stocks/ratio-matiere",
      },
      {
        text: "Les restaurants retrouvent les pertes (Déclarations) et l'écart théorique / réel.",
        href: "/stocks/pertes",
      },
    ],
  },
  {
    version: "0.392.0",
    date: "2026-12-13",
    title: "Achats : contrôle des commandes",
    highlights: [
      {
        text: "Nouvelle page Contrôle des commandes : commande, bon de livraison et facture Pennylane côte à côte, avec l'argent payé en trop.",
        href: "/achats/controle",
      },
      {
        text: "Un bouton « Demander l'avoir » quand il y a un écart ; un bouton « Relancer » pour un avoir sans réponse depuis plus de 7 jours.",
      },
      { text: "En haut : à récupérer, avoirs en attente, argent récupéré." },
    ],
  },
  {
    version: "0.391.0",
    date: "2026-12-13",
    title: "HACCP : « À faire maintenant » pour l'équipe",
    highlights: [
      { text: "La tablette HACCP montre d'abord la tâche du moment et son heure.", href: "/haccp" },
      { text: "Un bouton : « C'est fait », « Relever », « Remplir » ou « Contrôler »." },
      { text: "« Pourquoi ? » et quoi faire si ça ne va pas, en deux lignes." },
      { text: "Oubli : bandeau rouge et alerte sur le téléphone du responsable." },
      { text: "Heures des relevés et délai de l'alerte : Heures et rappels.", href: "/haccp/heures" },
    ],
  },
  {
    version: "0.390.0",
    date: "2026-12-13",
    title: "HACCP : plan de maîtrise sanitaire écrit pour vous",
    highlights: [
      {
        text: "HACCP › Plan de maîtrise sanitaire : ALTAIR l'écrit seul depuis vos réglages et vos relevés.",
        href: "/haccp/pms",
      },
      { text: "Vert : complet. Orange : à relire. Rouge : un bouton pour compléter." },
      { text: "« Valider le plan », PDF, et le contrôleur le télécharge depuis son accès." },
    ],
  },
  {
    version: "0.389.0",
    date: "2026-12-13",
    title: "RH : entretiens professionnels signés à l'écran",
    highlights: [
      {
        text: "RH › Entretiens : la date de chaque entretien professionnel est calculée seule (dans l'année de l'embauche, puis tous les 4 ans).",
        href: "/rh/entretiens",
      },
      {
        text: "« Commencer », 5 questions, vous signez tous les deux sur l'écran : le PDF se range seul dans le dossier du salarié.",
      },
    ],
  },
  {
    version: "0.388.0",
    date: "2026-12-13",
    title: "Achats : comparer les établissements, résumé du lundi",
    highlights: [
      {
        text: "Vos établissements classés par ratio matière, pertes et écarts de stock. Le meilleur en vert, le moins bon en rouge.",
        href: "/achats/etablissements",
      },
      {
        text: "Bouton « Recevoir chaque lundi » : achats de la semaine, écarts de livraison, hausses de prix et avoirs en attente, par e-mail.",
        href: "/achats/etablissements",
      },
    ],
  },
  {
    version: "0.387.0",
    date: "2026-12-13",
    title: "HACCP : le personnel formé à l'hygiène et les règles signées",
    highlights: [
      {
        text: "Nouvelle page Personnel et hygiène dans l'HACCP : vous voyez tout de suite qui est formé à l'hygiène et s'il manque quelqu'un (au moins une personne formée par établissement).",
        href: "/haccp/personnel",
      },
      {
        text: "Photographiez l'attestation de formation hygiène (14 h) avec le téléphone ou la tablette : elle est prête à montrer au contrôleur et rangée aussi dans les documents du salarié.",
      },
      {
        text: "Rappel de recyclage : la loi ne fixe pas de durée, vous choisissez (3 ans, 5 ans ou une date) et ALTAIR vous prévient.",
      },
      {
        text: "Règles d'hygiène du personnel (tenue, lavage des mains, bijoux, maladie…) : chaque salarié touche son nom sur la tablette, lit et signe avec le doigt.",
      },
    ],
  },
  {
    version: "0.386.0",
    date: "2026-12-13",
    title: "RH : la masse salariale",
    highlights: [
      {
        text: "Nouvel onglet RH › Masse salariale : coût de l'équipe prévu et réel, charges comprises, en % des ventes.",
        href: "/rh/masse-salariale",
      },
      { text: "Comparé à l'an dernier, en vert ou en rouge.", href: "/rh/masse-salariale?p=mois-precedent" },
      { text: "Détail par poste, par équipe et par semaine." },
      { text: "Le bulletin du mois s'affiche à côté de l'estimation, avec l'écart." },
      { text: "Charges patronales et primes se règlent depuis RH (à valider par votre expert-comptable)." },
    ],
  },
  {
    version: "0.385.0",
    date: "2026-12-13",
    title: "HACCP : les rappels de produits sont de retour",
    highlights: [
      {
        text: "L'onglet « Rappels produits » revient dans le menu HACCP. Chaque matin, ALTAIR compare les rappels officiels (RappelConso) à ce que vous avez acheté.",
        href: "/haccp/rappels",
      },
      {
        text: "Si un produit vous concerne, un bandeau rouge « ne pas servir » s'affiche en haut de l'accueil HACCP et de la tablette, pour toute l'équipe, jusqu'à ce que ce soit traité.",
      },
      {
        text: "Sur le rappel, un toucher suffit : « Pas chez nous », « Trouvé : rendu au fournisseur », « Trouvé : jeté » ou « Déjà consommé ». Tout est gardé pour le contrôle.",
      },
    ],
    fixes: ["Les rappels marqués « tous les lots » sont maintenant reconnus comme concernant tout le produit."],
  },
  {
    version: "0.384.0",
    date: "2026-12-13",
    title: "HACCP : la visite blanche, votre contrôle d'hygiène avant le vrai",
    highlights: [
      {
        text: "Nouvelle page Visite blanche : ALTAIR relit vos relevés, réceptions, nettoyages, étiquettes, huiles, nuisibles et actions correctives des 30 derniers jours, comme un inspecteur, et vous donne un niveau estimé (Très satisfaisant, Satisfaisant, À améliorer, À corriger d'urgence).",
        href: "/haccp/visite-blanche",
      },
      {
        text: "Chaque point à reprendre dit simplement quoi faire et pourquoi l'inspecteur le regarde, avec un bouton qui ouvre directement la bonne page. Le plus grave est en premier.",
      },
      {
        text: "C'est une estimation d'auto-contrôle, pas la note officielle : l'inspecteur regarde aussi les locaux, les tenues et les gestes sur place.",
      },
    ],
  },
  {
    version: "0.383.0",
    date: "2026-12-13",
    title: "HACCP : les allergènes de chaque plat pour toute l'équipe",
    highlights: [
      {
        text: "HACCP › Allergènes, aussi sur la tablette : touchez ce que le client ne mange pas, chaque plat répond « Convient », « Traces possibles » ou « Ne pas servir ». Rien à saisir.",
        href: "/haccp/allergenes",
      },
      {
        text: "Les plats dont les allergènes ne sont pas renseignés sont signalés en haut de la page et ne sont jamais annoncés comme convenant : « Ne pas garantir, demander au chef ». Une fiche sans aucun ingrédient est aussi signalée.",
      },
      {
        text: "Le dossier HACCP en PDF a une nouvelle rubrique « Allergènes de la carte », datée, avec les plats à compléter en premier.",
        href: "/haccp/dossier",
      },
    ],
  },
  {
    version: "0.382.0",
    date: "2026-12-12",
    title: "Planning : heures et coûts d'un seul coup d'œil",
    highlights: [
      {
        text: "Le panneau du bas du planning est plus compact : ventes, heures, productivité, coût et % tiennent ensemble à l'écran, sans faire défiler avec la souris.",
        href: "/planning",
      },
      { text: "Les cases d'objectifs sont à côté du nom de chaque ligne." },
    ],
  },
  {
    version: "0.381.0",
    date: "2026-12-12",
    title: "Application Commande sans cloche",
    highlights: [
      {
        text: "Dans l'application ALTAIR - COMMANDE, la cloche des notifications n'est plus en haut à droite : il reste votre profil et le bouton de déconnexion.",
      },
    ],
  },
  {
    version: "0.380.0",
    date: "2026-12-12",
    title: "Compte administrateur ALTAIR protégé par un code à 6 chiffres",
    highlights: [
      {
        text: "Le compte administrateur ALTAIR demande, à chaque connexion, le mot de passe puis un code à 6 chiffres affiché par une application gratuite sur votre téléphone (Google Authenticator, Microsoft Authenticator…).",
        href: "/profil",
      },
      {
        text: "Première connexion après la mise à jour : ALTAIR ouvre « Mon profil » pour scanner le QR code et vous donne 10 codes de secours à garder hors du téléphone. Les comptes des restaurants restent sans code.",
      },
    ],
  },
  {
    version: "0.379.0",
    date: "2026-12-12",
    title: "Ma carte : carte en ligne avec QR code, plats épuisés et mentions obligatoires",
    highlights: [
      {
        text: "Mes cartes s'affichent en vignettes, avec un badge « En ligne » et le nombre de plats épuisés du jour.",
      },
      {
        text: "Onglet « En ligne » d'une carte : mettez-la en ligne en un clic, puis imprimez la planche de QR codes (4 chevalets A6) pour vos tables. Vos clients lisent la carte sur leur téléphone, toujours à jour.",
      },
      {
        text: "En plein service, choisissez un plat puis « Épuisé aujourd'hui » : il est barré sur la carte en ligne jusqu'à minuit, puis revient tout seul.",
      },
      {
        text: "Onglet « Mentions » : ALTAIR relit la carte et signale ce qui manque (prix service compris, origine des viandes, boisson comprise dans les menus, allergènes, prix hors taxe). Un bouton ajoute la phrase en bas de la carte.",
      },
    ],
  },
  {
    version: "0.378.0",
    date: "2026-12-12",
    title: "Affichage : plus clair, avec QR code et logo",
    highlights: [
      {
        text: "Marketing › Affichage : vos affiches en vignettes, et les modèles rangés en Événements, Menus et formules, Infos pratiques.",
      },
      {
        text: "Nouveaux modèles de tous les jours : Horaires d'ouverture, Nous recrutons, Code Wi-Fi, Laissez-nous un avis, Allergènes, Vente à emporter.",
      },
      {
        text: "QR code sur l'affiche : avis Google, page allergènes, Instagram, site, Wi-Fi (le téléphone se connecte en scannant) ou le lien de votre choix.",
      },
      {
        text: "Votre logo se pose tout seul en bas de l'affiche (celui de la carte d'avis ou de la charte), avec une case pour le retirer.",
      },
      { text: "Éditeur plus aéré : grand aperçu et réglages en onglets (Textes, Style, QR et logo, Imprimer)." },
    ],
  },
  {
    version: "0.377.0",
    date: "2026-12-12",
    title: "Pages « alternative gratuite » sur le site",
    highlights: [
      {
        text: "Le site public a cinq nouvelles pages pour être trouvé sur Google par les restaurateurs qui cherchent une alternative gratuite aux logiciels payants.",
        href: "/decouvrir/alternatives",
      },
      {
        text: "Chaque page compare, besoin par besoin, ALTAIR et le logiciel payant, avec ses prix publics sourcés et datés, et dit franchement ce que l'autre logiciel fait et qu'ALTAIR ne fait pas.",
      },
      {
        text: "Le comparateur ajoute un logiciel HACCP ; le menu « Comparer » et le pied de page mènent aux nouvelles pages.",
      },
    ],
  },
  {
    version: "0.376.0",
    date: "2026-12-12",
    title: "Plus jamais bloqué sur « Accès refusé », mot de passe oublié pour les salariés",
    highlights: [
      {
        text: "« Accès refusé » montre avec quel compte vous êtes connecté et un bouton « Se déconnecter et changer de compte » : dans les applications, on n'est plus bloqué sur cet écran.",
      },
      {
        text: "Application PLANNING : un salarié sans accès au planning de l'équipe arrive directement sur son propre planning au lieu d'un refus.",
      },
      {
        text: "« Mot de passe oublié ? » sur l'écran de connexion : le salarié reçoit un lien par e-mail pour choisir un nouveau mot de passe, même si le restaurant n'a pas relié sa propre boîte Gmail (envoi par la boîte ALTAIR).",
        href: "/mot-de-passe-oublie",
      },
    ],
  },
  {
    version: "0.375.0",
    date: "2026-12-12",
    title: "Planning : vos objectifs de la semaine ou du mois, tapés directement",
    highlights: [
      {
        text: "Dans le panneau du bas du planning, chaque ligne a sa case : ventes de la semaine, heures max, productivité minimale, coût max en euros et masse salariale max en %. Tapez votre montant, il compte tout de suite.",
        href: "/planning",
      },
      { text: "Nouveau : un coût maximum en euros pour la semaine, en rouge s'il est dépassé." },
      {
        text: "Objectifs à la semaine ou au mois : choisissez dans le panneau (Semaine / Mois) ou dans RH. Au mois, la colonne de gauche montre les totaux du mois entier, avec heures max et coût max du mois.",
      },
      {
        text: "RH › Objectifs du planning : fixez vos objectifs une fois, ils restent valables pour les semaines suivantes tant que vous ne les changez pas, avec l'historique.",
        href: "/rh/objectifs",
      },
    ],
  },
  {
    version: "0.374.0",
    date: "2026-12-12",
    title: "Actualités Google : textes plus riches, sans nom de fichier",
    highlights: [
      {
        text: "Les actualités Google automatiques n'affichent plus jamais le nom d'un fichier photo (« Unnamed (1) », « IMG_… ») : une photo sans titre part avec un texte général.",
        href: "/reputation/photos",
      },
      {
        text: "Textes plus complets : nom de l'établissement bien écrit, quartier (ex. « votre brasserie à Paris 11e »), émojis adaptés aux plats et mots-dièse tirés de vos recherches Google.",
      },
      {
        text: "Donnez un titre à une photo (ex. « Spaghetti à la tomate ») dans Mes photos pour un texte sur mesure avec le bon émoji.",
      },
    ],
  },
  {
    version: "0.373.0",
    date: "2026-12-12",
    title: "Mes modules plus clair",
    highlights: [
      {
        text: "Accueil « Mes modules » : les quatre modules côte à côte sur ordinateur, chacun avec un filet et une pastille à sa couleur, ses écrans en liste et un bouton « Ouvrir » en bas.",
        href: "/",
      },
      {
        text: "Modules de votre compte : une tuile par module, cochée « Affiché » ou « Masqué », avec le bouton « Enregistrer les modules » à droite.",
      },
    ],
  },
  {
    version: "0.372.0",
    date: "2026-12-12",
    title: "« Se déconnecter » en bas du menu : sur téléphone seulement",
    highlights: [
      {
        text: "Sur ordinateur, le bouton du bas de la colonne de gauche est retiré : la déconnexion reste en haut à droite. Sur téléphone et tablette, il reste en bas du menu de chaque application.",
      },
    ],
  },
  {
    version: "0.371.0",
    date: "2026-12-12",
    title: "Familles : Poissons reste Poissons",
    highlights: [
      {
        text: "Une famille « Poissons » n'est plus changée toute seule en « Boissons ». « Poissons » est aussi dans la liste des familles proposées.",
        href: "/fournisseurs",
      },
      {
        text: "Si un fournisseur a été rangé par erreur dans « Boissons », cochez-le dans Fournisseurs puis « Changer de famille ».",
      },
    ],
  },
  {
    version: "0.370.0",
    date: "2026-12-12",
    title: "Comparatif fournisseurs plus clair et plus juste",
    highlights: [
      {
        text: "Achats › Comparatif fournisseurs : 4 chiffres clés en haut (produits comparables, part achetée au meilleur prix, économies possibles sur 12 mois, mercuriales à mettre à jour).",
        href: "/achats/comparatif",
      },
      {
        text: "Vue « Par fournisseur » : références, nombre de produits où il est le moins cher, écart moyen, frais de livraison, franco, jours de livraison, heure limite, date de la mercuriale (orange après 30 jours) et économies possibles.",
        href: "/achats/comparatif",
      },
      {
        text: "Vue « Par produit » : meilleur prix, 2e offre, ce que vous payez, écart et économie, avec recherche et famille.",
        href: "/achats/comparatif?vue=produits",
      },
      {
        text: "Avec plusieurs établissements, choisissez celui à comparer : prix payés et quantités sont ceux de cet établissement.",
      },
    ],
    fixes: [
      "Un produit n'est plus comparé quand ses deux références viennent du même fournisseur.",
      "Une offre masquée ou un fournisseur archivé ne sont plus présentés comme « meilleure offre ».",
      "Une bouteille ou une pièce dont la contenance est connue est comparée au litre ou au kg : une offre en litres et une offre à la bouteille deviennent comparables.",
    ],
  },
  {
    version: "0.369.0",
    date: "2026-12-12",
    title: "Planning fournisseurs : franco et délai modifiables directement",
    highlights: [
      {
        text: "Dans Fournisseurs › Le planning, changez le délai (Jour même, J+1, J+2…), l'heure limite de commande et le franco directement dans le tableau : c'est enregistré tout de suite.",
        href: "/fournisseurs?vue=planning",
      },
      {
        text: "La fiche du fournisseur et Commander reprennent aussitôt ces valeurs, et les jours « Cde » se recalculent avec le nouveau délai.",
      },
    ],
  },
  {
    version: "0.368.0",
    date: "2026-12-12",
    title: "Photothèque ALTAIR : les photos des produits arrivent toutes seules",
    highlights: [
      {
        text: "Admin ALTAIR › Achats › Photothèque produits : un ZIP de photos (une par produit, nommée comme le produit) est déposé une seule fois.",
        href: "/plateforme/phototheque",
      },
      {
        text: "Chaque produit de chaque restaurant dont le nom contient ces mots affiche aussitôt la photo : Commander, panier, mercuriales, stock, pertes, fiche produit. Rien à faire côté restaurant.",
      },
      {
        text: "La photo que le restaurant a mise lui-même passe toujours avant. Aucun doublon : une même image ou un même nom n'est jamais ajouté deux fois.",
      },
    ],
  },
  {
    version: "0.367.0",
    date: "2026-12-12",
    title: "Images des catégories",
    highlights: [
      {
        text: "Onze images de catégorie ALTAIR (Boissons, Boulangerie, Charcuterie, Crèmerie, Desserts, Épicerie, Fruits et légumes, Hygiène et entretien, Poissons et fruits de mer, Surgelés et glaces, Viandes et volailles) s'affichent toutes seules sur les catégories de ce nom, dans Commander et Mercuriales.",
      },
      { text: "Les noms proches sont reconnus aussi (Produits laitiers, Viandes, Légumes, Surgelés, Pâtisserie…)." },
      {
        text: "Dans Mercuriales › Catégories, ces images sont en tête du choix d'icône : vous pouvez les mettre sur n'importe quelle catégorie.",
        href: "/achats/mercuriales/categories",
      },
    ],
  },
  {
    version: "0.366.0",
    date: "2026-12-12",
    title: "Ajouter et supprimer des catégories",
    highlights: [
      {
        text: "Mercuriales › Catégories : un champ « Nouvelle catégorie » et le bouton « Ajouter » créent une catégorie, à remplir ensuite depuis la fiche d'un produit.",
        href: "/achats/mercuriales/categories",
      },
      {
        text: "La corbeille d'une catégorie la supprime : vous choisissez d'abord la catégorie qui reçoit ses produits (ou « Autres ») ; aucun produit n'est perdu.",
      },
      { text: "Le changement se voit tout de suite dans Commander et Mercuriales." },
    ],
  },
  {
    version: "0.365.0",
    date: "2026-12-12",
    title: "Applications plus simples sur téléphone",
    highlights: [
      {
        text: "Chaque application a sa propre barre en bas : Pointeuse (Aujourd'hui, Semaine, Émargement, Pointer), HACCP (Accueil, Relevés, Historique, Tâches), Planning (Planning, Équipe), Marketing (Ma carte, Affiches, Avis).",
      },
      {
        text: "Les sections d'un module sont des pastilles qui défilent au doigt ; titres plus courts, on arrive plus vite au contenu.",
      },
      {
        text: "Pointeuse sur téléphone : les trois chiffres côte à côte et une carte par salarié au lieu d'un tableau trop large.",
        href: "/pointeuse",
      },
      {
        text: "Dans les applications, le choix « Établissement + Afficher » en haut des pages disparaît : le bouton « Restaurant » du bandeau suffit.",
      },
    ],
  },
  {
    version: "0.364.0",
    date: "2026-12-12",
    title: "On peut se déconnecter de chaque application",
    highlights: [
      {
        text: "Dans chaque application (HACCP, Commande, Planning, Pointeuse, Marketing), le bas du menu montre qui est connecté et un bouton « Se déconnecter » en toutes lettres.",
      },
      {
        text: "Sur iPhone, le haut de l'application ne passe plus sous l'heure et la batterie : le profil et la déconnexion restent visibles.",
      },
      {
        text: "Tablette ou téléphone appairé (HACCP, Commande, borne de pointage) : bouton « Déconnexion » en haut, avec confirmation. Pour revenir, un responsable crée un nouveau code ou QR code, ou vous vous connectez avec votre compte.",
      },
      {
        text: "Dans une application installée, la déconnexion ramène à l'écran de connexion de cette application, jamais au site public.",
      },
    ],
  },
  {
    version: "0.363.0",
    date: "2026-12-12",
    title: "Photos en lot : les formats ne sont plus confondus",
    highlights: [
      {
        text: "Une dimension dans le nom de l'image (« sac-sous-vide-200x300 », « serviette-20x20 ») compte : chaque format reçoit sa propre photo au lieu d'être pris pour un doublon.",
        href: "/achats/mercuriales/photos",
      },
    ],
  },
  {
    version: "0.362.0",
    date: "2026-12-12",
    title: "Fournisseurs : rangés par famille",
    highlights: [
      {
        text: "Sur la fiche fournisseur, la famille se choisit dans une liste (Boucherie, Marée, Crèmerie, Fruits et légumes, Boissons…) ; « + Nouvelle famille… » pour en créer une.",
        href: "/fournisseurs",
      },
      { text: "« Sélectionner », cochez des fournisseurs puis « Changer de famille » : tous sont rangés d'un coup." },
      {
        text: "La liste est rangée par famille, avec des pastilles pour n'en afficher qu'une. Les cartes sont plus petites et montrent téléphone, délai, franco, jours de livraison et nombre de références.",
      },
      { text: "Une famille mal tapée (« boucheries », « cremerie ») est ramenée à la bonne : pas de doublon." },
    ],
  },
  {
    version: "0.361.0",
    date: "2026-12-12",
    title: "Planning : heures, coûts et productivité en bas de l'écran, en direct",
    highlights: [
      {
        text: "Le bouton statistiques du planning ouvre maintenant un panneau en bas de l'écran : vous voyez le planning et les chiffres en même temps, jour par jour sous chaque colonne.",
        href: "/planning",
      },
      {
        text: "Ajoutez, déplacez ou supprimez un shift : heures, coût, productivité et % des ventes changent aussitôt, la case modifiée clignote. Vert = objectif tenu, rouge = dépassé.",
      },
      {
        text: "Bouton « Objectifs » : masse salariale maximum (par exemple 25 % des ventes), productivité minimale et heures maximum de la semaine, à partir de la semaine affichée.",
      },
      {
        text: "Budget ou Réel : le prévu, ou les ventes de la caisse avec les heures validées ou pointées. Les ventes budgétées se tapent directement dans la case du jour.",
      },
    ],
  },
  {
    version: "0.359.0",
    date: "2026-12-12",
    title: "Sur ordinateur, l'application est plus compacte",
    highlights: [
      {
        text: "Sur PC, à 100 % dans Chrome, textes, menus et cartes sont un peu plus petits : on voit plus de chaque module sans faire défiler.",
      },
      {
        text: "La taille s'adapte à l'écran : 85 % sur un portable, 87,5 % sur un écran moyen, 90 % sur un grand écran.",
      },
      { text: "Téléphones, tablettes et site public ne changent pas." },
    ],
  },
  {
    version: "0.358.0",
    date: "2026-12-12",
    title: "Photos en lot : vous choisissez, et jamais de doublon",
    highlights: [
      {
        text: "Dans l'aperçu, chaque image a ses boutons : « Changer » (tapez le nom du produit), « Déposer quand même » sur un produit qui a déjà votre photo, « Ne pas poser » et « Annuler ».",
        href: "/achats/mercuriales/photos",
      },
      {
        text: "Aucun doublon : une même image en double dans le lot, ou déjà sur le produit, n'est pas posée ; un produit ne reçoit jamais deux images.",
      },
      {
        text: "Le bouton « Photos en lot » est aussi sur la page Comparatif fournisseurs.",
        href: "/achats/comparatif",
      },
    ],
  },
  {
    version: "0.357.0",
    date: "2026-12-12",
    title: "Mercuriales : la fiche produit complète en un clic",
    highlights: [
      {
        text: "Dans Mercuriales, cliquez sur un produit (onglet Produits) ou sur une référence (onglet Références fournisseurs) : la fiche produit complète s'ouvre.",
        href: "/achats/mercuriales",
      },
      {
        text: "Tout s'y modifie : nom, catégorie, famille, unité, conditionnement et contenance, photo, TVA, code-barres, allergènes.",
      },
      {
        text: "Nouveau bloc « Offres fournisseurs » : chaque fournisseur avec son prix, sa référence, son libellé et son conditionnement, modifiables sur place ; masquer dans Commandes, supprimer ou ajouter une offre.",
      },
    ],
  },
  {
    version: "0.356.0",
    date: "2026-12-12",
    title: "Achats : vos catégories de produits, à votre façon",
    highlights: [
      {
        text: "Mercuriales › crayon au bout des catégories : rangez-les avec les flèches gauche et droite, l'ordre est le même dans Commander.",
        href: "/achats/mercuriales/categories",
      },
      {
        text: "Renommez une catégorie : tous ses produits changent de famille. Un nom déjà pris regroupe les deux catégories.",
      },
      {
        text: "Changez l'icône, ou importez votre propre image : elle est recadrée en carré et réduite automatiquement à la taille d'une icône.",
      },
      { text: "Chaque restaurant a ses propres réglages ; la flèche ronde remet l'icône automatique." },
    ],
  },
  {
    version: "0.355.0",
    date: "2026-12-12",
    title: "Fournisseurs : la fiche se remplit toute seule",
    highlights: [
      {
        text: "En ajoutant ou en modifiant un fournisseur, tapez son SIRET : nom, TVA et adresse se remplissent depuis l'annuaire des entreprises.",
        href: "/fournisseurs?nouveau=1#nouveau",
      },
      {
        text: "Le champ Adresse propose les adresses au fil de la frappe, comme sur la fiche salarié ; le code postal et la ville suivent.",
      },
      {
        text: "Ce que vous avez déjà saisi n'est jamais écrasé : ALTAIR vous montre l'ancienne et la nouvelle valeur, vous choisissez « Remplacer » ou « Garder ma saisie ».",
      },
    ],
  },
  {
    version: "0.354.0",
    date: "2026-12-12",
    title: "Fournisseurs : en supprimer un ou plusieurs d'un coup",
    highlights: [
      {
        text: "Fournisseurs › « Sélectionner » : cochez un ou plusieurs fournisseurs (ou « Tout cocher »), puis « Supprimer ».",
        href: "/fournisseurs",
      },
      {
        text: "Avant de supprimer, une fenêtre montre ce qui sera effacé : nombre de prix de la mercuriale, numéros client, commandes types, logos, planning de livraison.",
      },
      {
        text: "Les commandes, réceptions, factures et avoirs déjà passés restent (comptabilité et HACCP), avec le nom du fournisseur. Un fournisseur sans historique est effacé entièrement.",
      },
      {
        text: "Les produits restent dans vos fiches techniques et inventaires ; seul leur prix chez ce fournisseur disparaît. La suppression est définitive et notée dans le journal.",
      },
    ],
  },
  {
    version: "0.353.0",
    date: "2026-12-12",
    title: "Achats : les photos de tous vos produits en une fois",
    highlights: [
      {
        text: "Mercuriales › « Photos en lot » : déposez un ZIP d'images (une par produit, nommée comme le produit) et ALTAIR pose chaque photo sur le bon produit.",
        href: "/achats/mercuriales/photos",
      },
      {
        text: "Accents, majuscules et pluriels sont ignorés : « carotte-jaune.webp » va sur « Carottes jaunes », jamais sur « Carotte violette ».",
      },
      {
        text: "Aperçu avant de poser : les images sans produit à ce nom, ou avec plusieurs produits possibles, sont listées pour que vous choisissiez.",
      },
      {
        text: "Une photo que vous avez mise vous-même n'est jamais remplacée, sauf si vous cochez « Remplacer aussi les photos que j'ai mises moi-même ». Un nouveau lot remplace la photo du lot précédent.",
      },
    ],
  },
  {
    version: "0.352.0",
    date: "2026-12-12",
    title: "Achats : exporter une mercuriale ou vos produits",
    highlights: [
      {
        text: "Mercuriales : un bouton « Exporter » ouvre un petit choix. Quoi : tout, un fournisseur ou une catégorie. Détail : toutes les références, ou le meilleur prix par produit. Format : Excel, CSV ou PDF.",
        href: "/achats/mercuriales",
      },
      {
        text: "Le choix reprend le fournisseur, la catégorie et la recherche déjà affichés sur la page. Seules les données de votre compte sont exportées.",
      },
    ],
  },
  {
    version: "0.351.0",
    date: "2026-12-12",
    title: "Planning fournisseurs : cochez les jours de livraison",
    highlights: [
      {
        text: "Dans Fournisseurs › Le planning, chaque jour de la semaine est une case : cochez ou décochez les jours où le fournisseur livre, c'est enregistré tout de suite.",
        href: "/fournisseurs?vue=planning",
      },
      {
        text: "Ces jours servent ensuite partout : dates de livraison proposées dans Commander, fiche du fournisseur et rappel « qui commander aujourd'hui ». La mention « Cde » indique le jour où passer commande.",
      },
    ],
    fixes: [
      "L'en-tête du tableau du planning (Fournisseur, Commande, Franco, jours de la semaine) s'affiche de nouveau.",
    ],
  },
  {
    version: "0.350.0",
    date: "2026-12-12",
    title: "HACCP : la réception de marchandises en 2 étapes, en 30 secondes",
    highlights: [
      {
        text: "Étape 1 : numéro du bon de livraison, photo du bon (l'appareil photo s'ouvre directement), fournisseur, catégories livrées (Frais, Surgelé, Sec, Autres) et état de la livraison (Conforme ou Non conforme).",
        href: "/haccp/receptions/nouvelle",
      },
      {
        text: "Étape 2 : une seule température par catégorie cochée (frais 4 °C maximum, surgelés −18 °C), avec de gros boutons + et −. Rien à saisir pour le sec. Puis « Ma réception est terminée » et Valider.",
      },
      {
        text: "Plus besoin de saisir chaque produit, ni DLC, ni numéro de lot, ni la propreté du camion : la traçabilité produit par produit reste dans Traçabilité. Le message « Produit obligatoire » a disparu.",
      },
      {
        text: "Un contrôle de température supplémentaire reste possible (frais, surgelé, poisson, viande hachée) quand votre plan de maîtrise sanitaire le demande.",
      },
      {
        text: "Non conforme : le problème, l'action corrective et la décision (accepter avec réserves ou refuser) ne sont demandés que dans ce cas.",
      },
      {
        text: "« Ajouter » un fournisseur directement depuis la réception. « Corriger cette réception » garde la version d'origine dans l'historique, avec le motif : aucune modification silencieuse.",
      },
    ],
  },
  {
    version: "0.349.0",
    date: "2026-12-12",
    title: "Site public : tout tient à l'écran",
    highlights: [
      {
        text: "Sur un ordinateur portable ou un écran réglé en grand (zoom Windows 125 % ou 150 %), le menu du haut et le bouton « Inscription gratuite » tiennent désormais en entier, sans rien couper à droite.",
      },
      {
        text: "Le grand titre d'accueil est plus mesuré : il s'adapte à la largeur et à la hauteur de l'écran et laisse voir le texte et les boutons dès l'arrivée sur le site.",
      },
    ],
  },
  {
    version: "0.348.0",
    date: "2026-12-12",
    title: "Inscription : votre SIRET suffit",
    highlights: [
      {
        text: "Pour créer le compte d'un restaurant, tapez d'abord le SIRET : raison sociale, forme juridique, TVA, siège, dirigeant, nom du restaurant, adresse, code APE et convention collective se remplissent tout seuls depuis l'annuaire public des entreprises. Tout reste modifiable.",
        href: "/inscription",
      },
      {
        text: "L'annuaire public ne donne ni l'e-mail ni le téléphone de la société : l'e-mail reprend celui de connexion, le téléphone est à taper. Les deux se modifient ensuite dans Administration, sur la fiche de l'établissement.",
      },
      {
        text: "Les modules ne se choisissent plus à l'inscription : à la première connexion, un écran vous demande lesquels utiliser (HACCP, RH & Planning, Achats, Marketing).",
      },
    ],
  },
  {
    version: "0.347.0",
    date: "2026-12-12",
    title: "Applications POINTEUSE, COMMANDE et HACCP : appairer avec un QR code",
    highlights: [
      {
        text: "Dans les applications ALTAIR - POINTEUSE, ALTAIR - COMMANDE et ALTAIR - HACCP, l'écran de connexion propose aussi « Appairer avec un QR code ou un code » : idéal pour la tablette ou le téléphone partagé du restaurant, sans compte personnel.",
      },
      {
        text: "Le QR code se scanne directement dans l'application avec l'appareil photo. Le code se crée dans Tablettes et téléphones du module (Pointeuse, HACCP ou Achats).",
        href: "/pointeuse/appareils",
      },
      {
        text: "Un code d'un autre module est refusé avec le nom de la bonne application à ouvrir, et il reste valable.",
      },
      {
        text: "ALTAIR - PLANNING et ALTAIR - MARKETING restent sur le compte de chaque salarié (son espace complet et son planning, et le Marketing seulement si ce module est coché sur sa fiche).",
      },
    ],
    fixes: ["Les photos des produits et des plats s'affichent dans les applications des stores."],
  },
  {
    version: "0.346.0",
    date: "2026-12-12",
    title: "Des e-mails ALTAIR plus soignés",
    highlights: [
      {
        text: "Les e-mails envoyés par ALTAIR (inscription, mot de passe, invitations, notifications) arrivent au nom « ALTAIR », avec le logo, une mise en page claire et un bouton pour ouvrir chaque lien.",
      },
      { text: "Tous les liens des e-mails mènent à altair.paris, la nouvelle adresse d'ALTAIR." },
    ],
  },
  {
    version: "0.344.0",
    date: "2026-12-12",
    title: "Planning : déplacer à gauche, dupliquer à droite",
    highlights: [
      {
        text: "Quand vous glissez un shift ou une absence sur le planning, la case visée se coupe en deux : lâchez sur la moitié gauche pour le déplacer, sur la moitié droite pour le dupliquer. Plus de petite fenêtre à choisir.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.343.0",
    date: "2026-12-12",
    title: "Groupes d'établissements et transfert de salarié",
    highlights: [
      {
        text: "L'administrateur ALTAIR réunit des établissements, même de comptes différents, dans un groupe et lui donne un ou plusieurs gérants : un seul identifiant ouvre tous les restaurants du groupe, en Directeur.",
      },
      {
        text: "Fiche salarié › Effectifs : « Transférer » vers un autre établissement du même groupe. Même société : il change d'établissement. Autre société : sa fiche et son contrat sont recopiés chez le nouvel employeur et le contrat d'ici se termine la veille.",
        href: "/equipe",
      },
    ],
  },
  {
    version: "0.342.0",
    date: "2026-12-12",
    title: "ALTAIR passe sur altair.paris",
    highlights: [
      {
        text: "La nouvelle adresse d'ALTAIR est altair.paris. Les liens des e-mails, des QR codes et du site public l'utilisent.",
      },
      {
        text: "L'ancienne adresse altair.klencio.fr continue de marcher : un visiteur y est renvoyé vers altair.paris. Si vous êtes déjà connecté, ou si une tablette est déjà reliée, rien ne change pour vous. Les applications des stores continuent de fonctionner.",
      },
    ],
  },
  {
    version: "0.341.0",
    date: "2026-12-11",
    title: "Site public : mieux trouvé sur Google",
    highlights: [
      {
        text: "Six nouvelles pages « Solutions » sur le site public : logiciel de restaurant gratuit, logiciel HACCP, planning, pointeuse, commandes fournisseurs et fiches techniques. Chacune explique le besoin en clair et renvoie au module.",
        href: "/decouvrir/solutions/logiciel-restaurant-gratuit",
      },
      {
        text: "Titres et descriptions des pages réécrits avec les mots que les restaurateurs tapent dans Google, et chaque page déclare sa propre adresse de référence (altair.paris).",
      },
      {
        text: "Informations lisibles par Google (logiciel gratuit, organisation, fil d'Ariane, questions fréquentes), sans aucune note ni avis inventé, et un résumé du site pour les assistants de recherche.",
      },
    ],
  },
  {
    version: "0.339.0",
    date: "2026-12-11",
    title: "Accès salarié : plus d'ancien « Espace salarié »",
    highlights: [
      {
        text: "La case « Espace salarié (ancien accès) » disparaît de la fiche salarié. Un salarié qui l'avait apparaît avec « Mon planning » coché ; ses accès changent seulement quand vous enregistrez.",
        href: "/equipe",
      },
    ],
  },
  {
    version: "0.338.0",
    date: "2026-12-11",
    title: "DPAE : un seul bouton, envoyée directement à l'URSSAF",
    highlights: [
      {
        text: "Fiche salarié › Contrats : un seul bouton « Envoyer la DPAE ». ALTAIR envoie la déclaration à l'URSSAF par l'API, après une confirmation.",
      },
      {
        text: "La DPAE envoyée se range toute seule dans le dossier du salarié, puis l'accusé de réception dès que l'URSSAF le remet. La DPAE passe alors à « enregistrée », sans rien d'autre à faire.",
      },
      {
        text: "Avant l'envoi, ALTAIR vérifie les mêmes règles que l'URSSAF et dit ce qu'il manque. Deux champs s'ajoutent aux mentions employeur : le code URSSAF et le code du service de santé au travail.",
        href: "/equipe/employeur",
      },
    ],
  },
  {
    version: "0.337.0",
    date: "2026-12-11",
    title: "Accès salarié : cochez les modules exacts",
    highlights: [
      {
        text: "Sur la fiche d'un salarié, « Accès salarié » propose maintenant les modules un par un : HACCP, Mon planning, Pointeuse, Commande, Marketing et RH et planning. Cochez-en un ou plusieurs.",
        href: "/equipe",
      },
      {
        text: "Le salarié ne voit que les modules cochés, et chaque application (HACCP, Pointeuse, Commande…) suit ces cases. Il reçoit par e-mail le lien de l'application de chaque module ajouté.",
      },
      { text: "Seuls les modules utilisés par votre restaurant sont proposés." },
    ],
  },
  {
    version: "0.336.0",
    date: "2026-12-11",
    title: "Achats : chaque restaurant gère tout lui-même",
    highlights: [
      {
        text: "Fournisseurs, mercuriales, historique des prix, meilleur prix et fiches produit sont de retour dans votre compte : vous les créez et les modifiez vous-même.",
        href: "/achats/mercuriales",
      },
      {
        text: "Nouveau produit et nouveau fournisseur directement depuis Mercuriales ; vos seuils d'alerte de prix dans Achats › Réglages.",
        href: "/stocks/produits/nouveau",
      },
      {
        text: "Vos numéros client se saisissent sur la fiche de chaque fournisseur, un par établissement ; le bon de commande imprime celui de l'établissement qui commande.",
        href: "/fournisseurs",
      },
      {
        text: "Un nouveau restaurant démarre sans aucune liste imposée. L'équipe ALTAIR ne modifie plus vos achats : elle peut seulement les consulter.",
      },
    ],
  },
  {
    version: "0.335.0",
    date: "2026-12-11",
    title: "Ma carte : modifiez votre carte librement",
    highlights: [
      { text: "Zoomez sur la carte (boutons ou Ctrl + molette) pour travailler les détails." },
      {
        text: "Cliquez sur un texte pour le choisir, puis glissez-le où vous voulez. Les flèches du clavier le déplacent au point près, un second clic change le texte.",
      },
      {
        text: "Pour le texte choisi : taille, gras, italique, couleur, dupliquer, remettre d'origine ou supprimer.",
      },
      {
        text: "Ajoutez un texte, un trait ou un rectangle (par exemple pour cacher une partie de la carte). Tout se retrouve dans le PDF à imprimer.",
      },
    ],
  },
  {
    version: "0.334.0",
    date: "2026-12-11",
    title: "Cinq applications pour les stores, une par module",
    highlights: [
      {
        text: "ALTAIR - HACCP, ALTAIR - PLANNING, ALTAIR - MARKETING, ALTAIR - POINTEUSE et ALTAIR - COMMANDE sont prêtes à être publiées sur Google Play et l'App Store (publication à venir).",
      },
      {
        text: "Chaque application ne montre que son module : une page d'un autre module explique où la trouver et ramène au module.",
      },
      {
        text: "Gérants de plusieurs restaurants : un bouton « Restaurant » en haut de l'application pour passer de l'un à l'autre avec un seul compte, le choix est retenu.",
      },
      {
        text: "Sans connexion internet, l'application affiche un écran clair et repart seule dès que le réseau revient.",
      },
    ],
  },
  {
    version: "0.333.0",
    date: "2026-12-11",
    title: "RH : feuille de présence mois par mois, avec la preuve des signatures",
    highlights: [
      {
        text: "Nouvel onglet RH › Feuille de présence : pour chaque salarié, ce qui était prévu au planning, l'heure d'arrivée et de départ pointée, les heures réalisées et la preuve de présence.",
        href: "/rh/presence",
      },
      {
        text: "Vue Mois, Semaine ou Jour : cliquez sur un jour ou une semaine du mois pour voir le détail. En vue Jour, la photo et la signature tracées sur la borne au pointage (gardées 31 jours).",
        href: "/rh/presence",
      },
      {
        text: "La signature du planning par le salarié (semaine ou mois) s'affiche avec sa date et l'image de la signature. Un point rouge signale un jour prévu sans aucun pointage.",
      },
      {
        text: "Bouton « PDF pour un contrôle » : la feuille de présence de la période, une page par salarié en vue mois, à remettre à un contrôleur URSSAF.",
      },
    ],
  },
  {
    version: "0.332.0",
    date: "2026-12-11",
    title: "Compte ALTAIR : tout voir, module par module",
    highlights: [
      {
        text: "Le compte ALTAIR n'a plus de planning, de « Nouveau salarié » ni aucune page de restaurant à lui : il contrôle tous les comptes clients.",
        href: "/plateforme",
      },
      {
        text: "HACCP : une vue d'ensemble de tous les établissements (relevés, nettoyages, réceptions et actions ouvertes des 7 derniers jours), tous les relevés de température et toutes les actions correctives.",
      },
      {
        text: "RH & Planning : les plannings de la semaine de chaque restaurant, tous les salariés avec leur contrat, les pointages du jour.",
      },
      {
        text: "Marketing : cartes, affiches, avis (note moyenne, sans réponse) et posts Google de chaque établissement, et la liste de tous les avis.",
      },
      {
        text: "Chaque page se filtre par client ou par établissement. Tout est en lecture : pour agir, « Se connecter » sur le compte du client. Un membre de l'équipe ALTAIR ne voit que ses modules et ses restaurants.",
      },
      {
        text: "Le compte ALTAIR n'a plus de planning, de « Nouveau salarié » ni aucune page de restaurant à lui : il contrôle tous les comptes clients.",
        href: "/plateforme",
      },
      {
        text: "HACCP : une vue d'ensemble de tous les établissements (relevés, nettoyages, réceptions et actions ouvertes des 7 derniers jours), tous les relevés de température et toutes les actions correctives.",
        href: "/plateforme/haccp",
      },
      {
        text: "RH & Planning : les plannings de la semaine de chaque restaurant, tous les salariés avec leur contrat, les pointages du jour.",
        href: "/plateforme/plannings",
      },
      {
        text: "Marketing : cartes, affiches, avis (note moyenne, sans réponse) et posts Google de chaque établissement, et la liste de tous les avis.",
        href: "/plateforme/marketing",
      },
      {
        text: "Chaque page se filtre par client ou par établissement. Tout est en lecture : pour agir, « Se connecter » sur le compte du client. Un membre de l'équipe ALTAIR ne voit que ses modules et ses restaurants.",
      },
    ],
  },
  {
    version: "0.331.0",
    date: "2026-12-11",
    title: "Planning : petite coche verte sur les shifts validés",
    highlights: [
      {
        text: "Quand vous validez un shift, une minuscule pastille verte avec une coche apparaît sur sa carte (semaine) et sur sa barre (vue Jour). La couleur du shift ne change pas.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.330.0",
    date: "2026-12-11",
    title: "Fiches techniques : importer celles déjà faites dans Excel",
    highlights: [
      {
        text: "Fiches techniques › « Importer (Excel) » : déposez votre fichier (ou le modèle à télécharger), chaque ingrédient est relié à vos produits, puis les fiches sont créées avec leur coût calculé.",
        href: "/menus/importer",
      },
      {
        text: "Avant d'importer, un aperçu montre chaque fiche : produit retenu pour chaque ingrédient, ce qui bloque (unité impossible, produit introuvable), fiches déjà présentes ignorées.",
      },
      { text: "Les produits que vous n'avez pas encore peuvent être créés au passage ; leur prix reste à compléter." },
    ],
  },
  {
    version: "0.329.0",
    date: "2026-12-11",
    title: "Avis Google : répondre à tous les anciens avis d'un coup, règles de réponses toutes simples",
    highlights: [
      {
        text: "Page Avis : « Répondre à tous les anciens avis » publie sur Google une réponse à chaque ancien avis sans réponse, avec votre réponse de sa note. L'envoi se fait tout seul, 40 par minute, de 8 h à 22 h.",
        href: "/reputation",
      },
      {
        text: "Règles de réponses : écrivez une réponse par note, de 5 à 1 étoile, et validez. C'est exactement votre texte qui est publié ({prenom} devient le prénom du client).",
        href: "/reputation/reponses",
      },
      {
        text: "Interrupteur « Automatique » : chaque nouvel avis Google reçoit votre réponse de sa note dès qu'il arrive.",
        href: "/reputation/reponses",
      },
      { text: "Retirés pour faire simple : ton, langue, mots interdits, alertes et transmissions des avis." },
    ],
  },
  {
    version: "0.328.0",
    date: "2026-12-11",
    title: "HACCP : choix « Sonde connectée » ou « Manuel » dans les relevés de température",
    highlights: [
      {
        text: "Dans Relevés de température, chaque équipement a deux boutons : « Sonde connectée » ou « Manuel ». Quand une sonde est reliée, « Sonde connectée » est choisi d'office et affiche la dernière mesure : rien à saisir. Vous pouvez toujours passer en « Manuel » pour saisir la température vous-même.",
        href: "/haccp/releves",
      },
    ],
  },
  {
    version: "0.327.0",
    date: "2026-12-11",
    title: "Fiches techniques : litres, centilitres et millilitres, calculés tout seuls",
    highlights: [
      {
        text: "Dans une fiche technique, chaque ingrédient peut se doser en L, cl, ml, kg ou g, même un produit acheté à la bouteille : 4 cl d'une bouteille de 70 cl sont calculés seuls.",
        href: "/menus/nouvelle",
      },
      {
        text: "La contenance est lue dans le nom du produit (« Rhum 70cl », « Coca 6x33 cl ») ; sinon on l'indique une fois, directement dans la fiche ou sur la fiche produit, et toutes les fiches la reprennent.",
      },
      {
        text: "ALTAIR ne convertit jamais un poids en volume (kg ↔ L) sans densité : la ligne est signalée et son coût reste « Donnée manquante ».",
      },
    ],
  },
  {
    version: "0.326.0",
    date: "2026-12-11",
    title: "RH : autorisations de travail des salariés étrangers, choisies dans la liste officielle",
    highlights: [
      {
        text: "Dans « Nouveau salarié » et « Modifier la fiche », un bloc « Autorisation de travail » : type de document choisi dans une liste déroulante avec recherche (titres de séjour, visas, récépissés, APS…), numéro, début de validité, expiration, date d'autorisation et « pas encore reçue ».",
        href: "/equipe/nouveau",
      },
      {
        text: "Un salarié peut avoir plusieurs documents (ancien titre, récépissé, nouveau titre) : « Ajouter une autorisation de travail », « Supprimer ce document ». Le plus récent sert aux contrats, au registre du personnel et aux alertes.",
      },
      {
        text: "RH À surveiller signale en rouge une autorisation pas encore reçue, et toujours le titre qui expire dans les 60 jours.",
        href: "/rh",
      },
    ],
  },
  {
    version: "0.325.0",
    date: "2026-12-11",
    title: "HACCP : refroidissement rapide tracé, avec la courbe",
    highlights: [
      {
        text: "Nouvelle page Refroidissement rapide : démarrez avec la température de départ, ajoutez des points pendant le service, terminez. Chaque mesure est horodatée et signée : la courbe est réelle, jamais supposée.",
        href: "/haccp/refroidissement",
      },
      {
        text: "Le registre répond à l'inspecteur : « sorti de la zone de danger en 1 h 15, à 13:35 ». Hors délai ou jamais sous 10 °C : action corrective obligatoire. Aussi dans le dossier PDF, l'accès contrôleur et l'export Excel.",
      },
      {
        text: "Réglez vos méthodes selon votre matériel : cellule de refroidissement, bain glacé, paliers, avec quantité conseillée, rappel de mesure et étapes proposées en un toucher. Plus strict que la règle si vous voulez, jamais moins.",
        href: "/haccp/refroidissement/methodes",
      },
      {
        text: "Sur la tablette et le téléphone HACCP, une tuile Refroidissement montre ceux en cours et passe au rouge au-delà du délai.",
      },
    ],
  },
  {
    version: "0.324.0",
    date: "2026-12-11",
    title: "Site public plus léger à charger",
    highlights: [
      {
        text: "Le site public se charge avec deux fois moins de requêtes et garde ses images en mémoire ; son apparence ne change pas.",
        href: "/decouvrir",
      },
    ],
  },
  {
    version: "0.323.0",
    date: "2026-12-11",
    title: "Signature du salarié dans l'export du mois ; e-mails d'équipe envoyés même sans Gmail relié",
    highlights: [
      {
        text: "Export du mois pour la comptable : dernière colonne « Signature salarié » avec sa signature quand il a signé tout le mois, sinon « Partiel », « À re-signer » ou « Non signé ». Une page « Signatures des salariés » liste les périodes signées avec la date et l'heure, pour un contrôle URSSAF.",
        href: "/planning/export-mois",
      },
      {
        text: "Tant que votre boîte Gmail n'est pas reliée, ALTAIR envoie à votre place les plannings, les demandes de signature, les invitations et les bons de commande, au nom de votre restaurant (« via ALTAIR »), dans la limite de 40 e-mails par heure et 150 par jour.",
        href: "/equipe/emails",
      },
      {
        text: "Reliez votre boîte Gmail pour que vos salariés et fournisseurs puissent vous répondre directement.",
        href: "/equipe/emails",
      },
    ],
  },
  {
    version: "0.322.0",
    date: "2026-12-11",
    title: "Export du mois : toutes les absences courantes ; planning envoyé à signer tout seul",
    highlights: [
      {
        text: "Export du mois pour la comptable : les colonnes de droite montrent toujours repos, congés payés, arrêt maladie, accident du travail, accident de trajet, maladie professionnelle, maternité, paternité, sans solde et absence injustifiée, même à zéro, puis les autres absences du mois.",
        href: "/planning/export-mois",
      },
      {
        text: "« Envoyer à signer » : choisissez un envoi automatique chaque semaine (le lundi à 9 h, la semaine passée) ou une fois par mois (le 1er à 9 h, le mois passé). Ceux qui ont déjà signé ne sont pas relancés.",
        href: "/planning/signatures",
      },
    ],
  },
  {
    version: "0.321.0",
    date: "2026-12-11",
    title: "HACCP : la page Sondes présente les capteurs connectés, alerte immédiate en cas d'écart",
    highlights: [
      {
        text: "La page Sondes de température présente les capteurs connectés 24/7 : relevés 24/7 même fermé, installation sans technicien, alerte en cas d'écart, registres HACCP automatiques. Les boutons « Exporter les relevés » et « Dossier HACCP en PDF » sont juste en dessous.",
        href: "/haccp/sondes",
      },
      {
        text: "Quand une sonde mesure une température hors de la plage fixée, les responsables HACCP de l'établissement sont prévenus tout de suite (cloche, e-mail et téléphone selon leurs préférences), une fois par écart et pas à chaque mesure.",
        href: "/notifications/preferences",
      },
    ],
  },
  {
    version: "0.320.0",
    date: "2026-12-11",
    title: "Site public : l'HACCP raconté en quatre situations",
    highlights: [
      {
        text: "La page HACCP du site public présente quatre situations de terrain : le coup de feu, l'équipe qui change, le contrôle à l'improviste, les papiers qui s'entassent.",
        href: "/decouvrir/modules/haccp",
      },
    ],
  },
  {
    version: "0.319.0",
    date: "2026-12-11",
    title: "HACCP : étiquettes DLC en deux gestes, imprimante Brother en direct",
    highlights: [
      {
        text: "Les étiquettes DLC reviennent dans le HACCP : touchez le produit (préparation, produit entamé ou plat témoin), vérifiez la DLC, le préparateur et les allergènes déjà remplis, puis Imprimer.",
        href: "/haccp/etiquettes",
      },
      {
        text: "Le préparateur est imprimé sur l'étiquette : l'équipe du planning du jour est proposée en premier, et la tablette se souvient du dernier choisi.",
      },
      {
        text: "Avec une Brother QL-820NWB ou QL-1110NWB et l'application gratuite Brother Smooth Print, l'étiquette part en un geste (réglage « Imprimante » sur l'écran). Sinon, le PDF au format du rouleau s'imprime par AirPrint comme avant.",
      },
    ],
  },
  {
    version: "0.318.0",
    date: "2026-12-11",
    title: "Planning : repos hebdomadaire en favori et prérempli, repas sur place compris",
    highlights: [
      {
        text: "« Repos hebdomadaire » est en favori au-dessus de la grille : glissez-le sur la case d'un salarié. Il se pose aussi en un clic dans le volet « + ». Choisissez vos absences favorites avec l'étoile dans Horaires types.",
        href: "/planning/modeles",
      },
      {
        text: "Les jours « Indisponible » de la fiche salarié (Disponibilités) sont posés d'avance en repos hebdomadaire sur le planning, dès la semaine en cours. Vous les déplacez ou les supprimez librement : un repos retiré n'est jamais reposé.",
        href: "/planning",
      },
      {
        text: "Un shift peut être marqué « Repas sur place compris » (avantage en nature), aussi sur un horaire type : le repas suit chaque shift posé avec lui, s'affiche 🍽️ et part dans l'export du mois pour le comptable.",
      },
    ],
  },
  {
    version: "0.317.0",
    date: "2026-12-11",
    title: "L'adresse du site n'enferme plus sur la connexion",
    highlights: [
      {
        text: "Après une session expirée, l'adresse du site ouvre de nouveau la page d'accueil publique au lieu de rester sur l'écran de connexion.",
      },
      { text: "L'écran de connexion a un lien « Retour au site ALTAIR ».", href: "/login" },
    ],
  },
  {
    version: "0.316.0",
    date: "2026-12-10",
    title: "Site public : Google peut lire le plan du site",
    highlights: [
      {
        text: "Le plan du site (sitemap) est maintenant lisible par Google, ainsi que l'affichage complet des pages publiques.",
      },
    ],
  },
  {
    version: "0.315.0",
    date: "2026-12-10",
    title: "Base Achats : ranger plusieurs produits d'un coup, bouton « Tout afficher »",
    highlights: [
      {
        text: "Base Achats : cochez des produits, choisissez une famille en bas de l'écran et rangez-les tous d'un coup.",
      },
      {
        text: "« Tout afficher » à côté des numéros de page : Base Achats, Commander, mercuriales, avis et nouveautés. « Par pages » revient aux pages.",
      },
    ],
  },
  {
    version: "0.314.0",
    date: "2026-12-10",
    title: "Site public : prêt pour Google Search Console",
    fixes: [
      "La page d'accueil publique pouvait afficher une erreur au lieu du site : corrigé, et chaque mise en ligne la contrôle désormais.",
    ],
    highlights: [
      {
        text: "Le site public porte la balise de vérification Google : il peut être déclaré dans Google Search Console, avec son plan du site.",
      },
    ],
  },
  {
    version: "0.313.0",
    date: "2026-12-10",
    title: "Affichage : 20 polices de plus en liste déroulante, modèles avec vos fonds",
    highlights: [
      {
        text: "Polices des textes et du titre dans une liste déroulante, chaque nom écrit dans sa police.",
      },
      { text: "20 polices gratuites de plus (calligraphie, craie, enseigne, bistrot…), aussi dans le PDF." },
      {
        text: "Modèles : chaque vignette montre déjà votre fond d'affiche de la catégorie, et l'affiche part sur ce fond.",
      },
    ],
  },
  {
    version: "0.312.0",
    date: "2026-12-10",
    title: "Ma carte : la police d'origine est gardée, boutons Annuler et Rétablir",
    highlights: [
      {
        text: "Un texte modifié garde la police de votre carte, à l'écran comme dans le PDF à imprimer.",
      },
      {
        text: "Annuler et Rétablir au-dessus de la carte (ou Ctrl+Z et Ctrl+Y) pour revenir sur une modification ou la remettre.",
      },
    ],
  },
  {
    version: "0.311.0",
    date: "2026-12-10",
    title: "Mon compte : e-mail, nom d'utilisateur et suppression d'un membre",
    highlights: [
      {
        text: "Structure et administration : nouvelle carte « Mon compte » pour changer votre e-mail de connexion et votre mot de passe (votre mot de passe actuel est redemandé).",
        href: "/administration",
      },
      { text: "Vous pouvez choisir un nom d'utilisateur et vous connecter avec lui au lieu de l'e-mail." },
      {
        text: "Membres : un bouton « Supprimer le membre » sur chaque ligne, avec confirmation. Jamais vous-même ni le propriétaire du compte.",
      },
    ],
  },
  {
    version: "0.310.0",
    date: "2026-12-10",
    title: "Nouveau site public d'ALTAIR",
    highlights: [
      {
        text: "Le site public est entièrement refait : accueil animé, une page par module, les applications, ALTAIR par métier et pour les groupes.",
        href: "/decouvrir",
      },
      {
        text: "Comparateur de logiciels avec des prix publics vérifiés et leurs sources, et calculateur d'économies sur 1, 5 et 10 ans.",
        href: "/decouvrir/comparateur",
      },
      {
        text: "Démonstration à essayer sans compte, avec des données fictives : relevés HACCP, planning, commande et pointeuse.",
        href: "/decouvrir/demonstration",
      },
      {
        text: "Le site public peut maintenant être trouvé sur Google. L'application, elle, reste hors des moteurs de recherche.",
      },
    ],
  },
  {
    version: "0.309.0",
    date: "2026-12-10",
    title: "Déconnexion : retour à la page d'accueil",
    highlights: [
      {
        text: "Après « Se déconnecter », vous revenez sur la page d'accueil d'ALTAIR au lieu de rester sur l'écran de connexion.",
      },
      {
        text: "Dans une application installée (icône HACCP, Achats, Planning…) et dans Mon espace salarié, la déconnexion ramène toujours à sa propre connexion.",
      },
    ],
  },
  {
    version: "0.308.0",
    date: "2026-12-10",
    title: "Admin ALTAIR : icônes des familles de produits",
    highlights: [
      {
        text: "Base Achats : « Changer les icônes » à côté des familles. Touchez l'icône d'une famille et choisissez-en une autre ; elle est enregistrée tout de suite.",
      },
      {
        text: "L'icône choisie s'affiche chez tous les restaurants, dans Commander et les mercuriales. La flèche ramène l'icône automatique.",
      },
    ],
  },
  {
    version: "0.307.0",
    date: "2026-12-10",
    title: "Admin ALTAIR : passer d'un restaurant à l'autre sous le logo",
    highlights: [
      {
        text: "Compte administrateur ALTAIR : le menu sous le logo liste tous les restaurants inscrits ; choisissez-en un, RH & Planning, Achats et HACCP s'ouvrent aussitôt sur ce restaurant. Le bandeau bleu « Assistance » rappelle où vous êtes ; « Mon compte » ou « Quitter » vous ramène chez vous.",
      },
      {
        text: "Équipe Admin ALTAIR : nouveau pôle Marketing, et pour chaque membre, les restaurants qui lui sont confiés (tous, ou seulement ceux cochés).",
      },
      {
        text: "Un membre de l'équipe a sa propre connexion, passe d'un restaurant confié à l'autre avec le même menu, et n'y voit que ses modules : jamais l'Administration du client ni la vôtre.",
      },
    ],
  },
  {
    version: "0.306.0",
    date: "2026-12-10",
    title: "RH & Planning : la ligne RH tout en bas",
    highlights: [
      {
        text: "Dans le menu RH & Planning, la ligne « RH » est maintenant la dernière, sous Planning, Équipe et Pointeuse.",
        href: "/rh",
      },
    ],
  },
  {
    version: "0.304.0",
    date: "2026-12-10",
    title: "Référencement : la fiche publique modifie votre fiche Google",
    highlights: [
      { text: "Fiche publique : votre fiche Google s'affiche telle quelle (description, téléphone, site, horaires)." },
      {
        text: "Modifiez puis « Enregistrer et mettre à jour Google » : les changements partent directement sur votre fiche Google.",
      },
      { text: "Horaires : deux plages par jour (midi et soir), fermeture après minuit possible." },
    ],
  },
  {
    version: "0.303.0",
    date: "2026-12-10",
    title: "Avis Google : réponses à la minute, lien d'avis automatique, tous les anciens avis",
    highlights: [
      {
        text: "Réponses automatiques aux avis Google à la minute près : délai réglé en minutes (0 = tout de suite), avis lus chaque minute.",
      },
      { text: "Lien et QR code d'avis : le lien de votre fiche Google est repris tout seul, plus rien à copier." },
      {
        text: "Avis Google : au-delà des 1 000 premiers, les avis plus anciens arrivent maintenant à leur tour, 1 000 de plus à chaque lecture (chaque minute), jusqu'au dernier.",
      },
      { text: "Réputation : 20 avis par page, avec Précédent et Suivant." },
    ],
    fixes: ["Connexion Google : la liste « Fiche Google » affiche bien la fiche enregistrée."],
  },
  {
    version: "0.302.0",
    date: "2026-12-10",
    title: "Base Achats : fournisseurs et prix par établissement",
    highlights: [
      {
        text: "Base Achats : choisissez un établissement en haut pour voir et modifier ses propres prix ; les produits restent communs, sans doublon.",
      },
      { text: "Sur chaque fournisseur, une pastille par établissement pour l'ajouter ou le retirer." },
      {
        text: "Mercuriale : cochez le ou les établissements concernés, seuls leurs prix changent. Au départ, chaque établissement reprend les prix de la base.",
      },
    ],
  },
  {
    version: "0.301.0",
    date: "2026-12-10",
    title: "Achats : panier tout dans l'écran du téléphone",
    highlights: [
      {
        text: "Mon panier : la date de livraison est un seul bouton ; touchez-le pour voir seulement les jours où le fournisseur peut livrer.",
      },
      {
        text: "Sur téléphone, tout le panier tient dans la largeur de l'écran : plus besoin de glisser sur le côté, même avec un nom de fournisseur très long.",
      },
      {
        text: "Un seul titre « Mon panier » en haut, des messages plus courts, et la recommandation n'apparaît que s'il manque un produit.",
      },
    ],
  },
  {
    version: "0.300.0",
    date: "2026-12-10",
    title: "Achats : frais de livraison par fournisseur, TVA 20 %",
    highlights: [
      {
        text: "Base Achats : pour chaque fournisseur, choisissez pas de frais de livraison, un montant fixe, ou un montant offert à partir d'un total HT.",
      },
      {
        text: "Les frais de livraison comptent dans la TVA à 20 %, et le total TTC s'affiche sur la commande et le bon PDF.",
      },
    ],
  },
  {
    version: "0.299.0",
    date: "2026-12-09",
    title: "ALTAIR, idée originale de Jonas depuis 2021",
    highlights: [
      {
        text: "La page d'accueil publique, la connexion, l'inscription et les conditions d'utilisation affichent « © 2021 ALTAIR » et « Idée originale de Jonas, depuis 2021, conçue au fil d'années d'expérience sur le terrain ».",
      },
    ],
  },
  {
    version: "0.298.0",
    date: "2026-12-09",
    title: "Contrats : tout se complète depuis Structure et administration",
    highlights: [
      {
        text: "Générer un document : chaque information manquante est un lien qui vous mène directement à l'endroit où la saisir (établissement, contrat ou fiche du salarié).",
        href: "/equipe",
      },
      {
        text: "Structure et administration montre, pour chaque établissement, ce qu'il manque pour remplir les contrats (représentant, URSSAF, numéro de cotisant…).",
        href: "/administration",
      },
      {
        text: "L'URSSAF de rattachement est proposée d'après le code postal du restaurant, et la durée hebdomadaire est demandée dès la saisie du contrat.",
      },
    ],
  },
  {
    version: "0.297.0",
    date: "2026-12-09",
    title: "Achats : l'icône du téléphone s'ouvre sur l'accueil du module",
    highlights: [
      {
        text: "L'icône Achats ajoutée à l'écran d'accueil du téléphone ou de la tablette s'ouvre maintenant sur l'accueil du module (Commander, Réceptions, Inventaires…).",
        href: "/achats/accueil",
      },
    ],
    fixes: [
      "L'icône Achats affichait « Page introuvable » sur les comptes restaurant et tablette : elle ouvrait le tableau de bord Achats, réservé à l'administration ALTAIR. Les icônes déjà installées sont redirigées vers l'accueil du module, sans les réinstaller.",
    ],
  },
  {
    version: "0.296.0",
    date: "2026-12-09",
    title: "Achats : numéro client par établissement et franco minimum",
    highlights: [
      {
        text: "Admin ALTAIR : chaque établissement a son propre numéro client chez chaque fournisseur, saisi dans un tableau ; un numéro en double est refusé.",
      },
      {
        text: "Le bon de commande n'imprime que le numéro de l'établissement qui commande ; s'il manque, un avertissement rouge s'affiche avant l'envoi.",
        href: "/achats/catalogue",
      },
      {
        text: "Une commande sous le franco du fournisseur ne part plus. Avec plusieurs fournisseurs, validez celles qui atteignent le franco : les autres restent dans le panier.",
        href: "/achats/catalogue",
      },
    ],
  },
  {
    version: "0.295.0",
    date: "2026-12-08",
    title: "RH & Planning : le sous-menu RH",
    highlights: [
      {
        text: "Nouvelle page RH dans RH & Planning, avec 5 onglets : À surveiller, Congés payés, Bande d'heures, Acomptes et Absences.",
        href: "/rh",
      },
      {
        text: "À surveiller : fins de période d'essai et de CDD, titres de séjour, visites médicales, entretiens professionnels, DPAE, congés N-1 à solder, chiffres clés du mois.",
        href: "/rh",
      },
      {
        text: "Congés payés mois par mois : ce qui était acquis et pris les mois passés, et la projection des mois à venir avec les congés déjà posés.",
        href: "/rh/conges",
      },
      {
        text: "Bande d'heures : corrigez un compteur ou reportez le solde sur l'année suivante, avec un motif.",
        href: "/rh/bande-heures",
      },
      {
        text: "Acomptes : acceptez ou refusez les demandes, marquez-les versés et téléchargez l'attestation de versement.",
        href: "/rh/acomptes",
      },
    ],
  },
  {
    version: "0.294.0",
    date: "2026-12-08",
    title: "Ma carte : modifier la carte par message",
    highlights: [
      {
        text: "Ma carte : écrivez ce qu'il faut changer (« Enlève le tartare », « Ajoute burger du chef 18 € dans les plats », « croque à 13,50 », « +1 € sur les desserts », « Déplace X après Y ») et la carte change tout de suite.",
      },
      {
        text: "Un plat ajouté prend la police, la taille et la couleur des autres plats de la rubrique ; un plat retiré fait remonter ceux du dessous.",
      },
      { text: "Bouton Annuler, et surlignage bleu ou vert à l'écran seulement : le PDF à imprimer reste propre." },
    ],
  },
  {
    version: "0.293.0",
    date: "2026-12-08",
    title: "Google : l'onglet « Ma fiche »",
    highlights: [
      {
        text: "Marketing › Google › Ma fiche : votre note, les vues de votre fiche, les appels, les itinéraires et les recherches qui vous ont trouvé, en un écran.",
        href: "/reputation/fiche",
      },
      {
        text: "« Avis reçus ce mois-ci » face au mois dernier, et à la même date le mois dernier.",
        href: "/reputation/fiche",
      },
      {
        text: "« Vers la note suivante » : le nombre d'avis 5 ★ qu'il vous faut encore. Il baisse avec chaque 5 ★ et remonte après un avis faible.",
      },
      {
        text: "Les vues, appels et recherches arrivent dès que Google accorde l'accès à ALTAIR (demande en cours). Les avis sont déjà comptés.",
      },
    ],
  },
  {
    version: "0.292.0",
    date: "2026-12-08",
    title: "Carte d'avis à imprimer, modifiable par message",
    highlights: [
      {
        text: "Lien et QR code d'avis : une carte prête à imprimer avec votre logo, votre nom, le QR code vers Google et vos infos au verso. Carte de visite, chevalet de table, autocollant ou taille libre.",
        href: "/reputation/lien",
      },
      {
        text: "Écrivez vos changements dans le chat (« fond bleu marine », « téléphone : … », « QR plus grand ») : la carte change tout de suite, avec un bouton Annuler.",
        href: "/reputation/lien",
      },
      {
        text: "Téléchargez le PDF : fond perdu et traits de coupe pour l'imprimeur, ou une planche A4 de 10 cartes pour l'imprimante du bureau.",
      },
    ],
  },
  {
    version: "0.291.0",
    date: "2026-12-08",
    title: "L'équipe suit le poste du contrat",
    highlights: [
      {
        text: "Un salarié passé d'un contrat en cuisine à un contrat de serveur passe tout seul dans l'équipe Salle (et Bar, Accueil, Cuisine selon le poste), le jour où le contrat commence.",
      },
    ],
  },
  {
    version: "0.290.0",
    date: "2026-12-08",
    title: "Achats : la TVA de chaque produit",
    highlights: [
      {
        text: "Chaque produit a maintenant son taux de TVA : 0 %, 5,5 %, 10 % ou 20 %, au choix dans un menu (Base Achats et fiche produit).",
        href: "/plateforme/achats",
      },
      {
        text: "Base Achats : « Proposer la TVA des produits sans taux » remplit d'un clic les produits sans taux d'après leur catégorie (alimentaire 5,5 %, vin, bière et alcools 20 %, autres boissons 5,5 %, entretien 20 %). Chaque taux reste modifiable et arrive chez les restaurants.",
      },
      {
        text: "Commandes : la TVA par taux et le total TTC s'affichent sous le total HT, et figurent sur le bon de commande PDF. Si un produit n'a pas de taux, ALTAIR l'indique au lieu de calculer un total faux.",
        href: "/achats/commandes",
      },
    ],
  },
  {
    version: "0.289.0",
    date: "2026-12-08",
    title: "Corriger un contrat saisi par erreur",
    highlights: [
      {
        text: "Fiche salarié › Contrats : « Corriger la saisie » sur chaque contrat ou avenant, dates comprises (par exemple une date de début à demain au lieu d'aujourd'hui), tant que le salarié ne l'a pas signé.",
      },
      { text: "« Supprimer (saisi par erreur) » pour un contrat ou un avenant en trop, jamais signé." },
      { text: "Un contrat qui commence plus tard s'affiche « Contrat à venir » avec ses actions." },
    ],
  },
  {
    version: "0.288.0",
    date: "2026-12-08",
    title: "Fournisseurs : masquer un fournisseur pour certains restaurants",
    highlights: [
      {
        text: "Fournisseurs : sur chaque fournisseur de la Base Achats, « Masquer… » permet de choisir les restaurants qui ne le voient plus (un, plusieurs ou aucun). Les autres continuent de le voir.",
        href: "/fournisseurs",
      },
      {
        text: "Un fournisseur masqué disparaît de chez ces restaurants (leurs commandes passées restent) et ne leur revient pas. Décochez-le pour le leur rendre, avec ses prix.",
      },
      { text: "Le bouton « Trouver les logos » est retiré. Le logo d'un fournisseur se dépose sur sa fiche." },
    ],
  },
  {
    version: "0.287.0",
    date: "2026-12-08",
    title: "Avis Google : réponses automatiques riches en mots-clés",
    highlights: [
      {
        text: "Chaque réponse à un avis positif reprend maintenant deux mots-clés (ceux de la note, sinon ceux de votre fiche Référencement, sinon « restaurant + ville »), avec le prénom du client.",
        href: "/reputation/reponses",
      },
      {
        text: "Règles de réponse : plus d'exemples affichés, la réponse est écrite automatiquement pour chaque avis.",
        href: "/reputation/reponses",
      },
      {
        text: "« Ajouter un avis » et « Importer des avis » sont retirés : les avis arrivent de Google.",
        href: "/reputation",
      },
    ],
  },
  {
    version: "0.286.0",
    date: "2026-12-08",
    title: "Signature, paraphe et tampon sur les documents",
    highlights: [
      {
        text: "Administration › votre établissement : le président ou le gérant qui signe, sa signature tracée une fois, son paraphe (ses initiales) et le tampon de la société.",
        href: "/administration",
      },
      {
        text: "En générant un document, glissez la signature et le tampon où vous voulez, puis « Signer et tamponner ».",
      },
      { text: "Contrats et avenants : les paraphes de l'employeur et du salarié en bas de chaque page." },
      {
        text: "Le salarié trace sa signature une fois dans Mon espace › Moi › Ma signature, puis signe ses documents et son planning en un clic.",
      },
      {
        text: "Les mentions employeur sont maintenant dans la fiche de l'établissement (Administration), plus dans une page à part de l'Équipe.",
        href: "/administration",
      },
    ],
  },
  {
    version: "0.285.0",
    date: "2026-12-08",
    title: "Planning : modifier les shifts en glissant sur la grille",
    highlights: [
      {
        text: "Semaine : tirez le bord gauche ou droit d'un shift pour changer son début ou sa fin, par quarts d'heure. Les nouveaux horaires s'affichent pendant le geste et s'enregistrent au lâcher.",
        href: "/planning",
      },
      {
        text: "Jour : chaque salarié a sa ligne, même sans shift. Glissez sur une zone vide pour dessiner un shift, glissez une barre pour la décaler, tirez ses bords pour changer le début ou la fin.",
        href: "/planning?vue=jour",
      },
      {
        text: "Les shifts déjà validés se modifient aussi en glissant, comme dans la fenêtre du shift (chaque changement est noté au journal).",
      },
    ],
  },
  {
    version: "0.284.0",
    date: "2026-12-08",
    title: "Connexion Google : attente de l'accès Google expliquée",
    highlights: [
      {
        text: "Quand votre compte Google est relié mais que Google n'a pas encore ouvert l'accès à ALTAIR, la page Connexion Google le dit clairement (rien à faire de votre côté) au lieu d'un message d'erreur.",
        href: "/reputation/google",
      },
    ],
  },
  {
    version: "0.283.0",
    date: "2026-12-08",
    title: "Réembaucher un salarié, nationalité en liste",
    highlights: [
      {
        text: "Un salarié sorti des effectifs se réembauche depuis sa fiche : onglet Contrats › nouveau contrat. Il redevient actif et ses anciens contrats restent dans l'historique.",
      },
      { text: "Contrat terminé à une date à venir : Actions › « Nouveau contrat après celui-ci »." },
      {
        text: "Fiche salarié : la nationalité se choisit dans la liste des pays, plus d'erreur de frappe dans les contrats.",
      },
      {
        text: "Planning : « Fin de contrat » s'affiche le dernier jour du contrat, et plus aucun shift ne peut être posé après, jusqu'à un nouveau contrat.",
      },
    ],
  },
  {
    version: "0.282.0",
    date: "2026-12-08",
    title: "La fiche de la société se remplit avec le SIRET",
    highlights: [
      {
        text: "Dans Structure et administration, tapez le SIRET (ou le SIREN) : raison sociale, forme juridique, SIREN, TVA intracommunautaire, représentant légal et siège se remplissent tout seuls depuis l'annuaire public des entreprises.",
        href: "/administration",
      },
      {
        text: "Une société existante peut maintenant être modifiée (« Modifier la société »), avec le même remplissage automatique.",
        href: "/administration",
      },
      {
        text: "Pour un établissement : adresse, code postal, ville, code APE et convention collective se remplissent au SIRET ; date de création, effectif et siège sont affichés pour vérifier.",
        href: "/administration",
      },
      {
        text: "Mentions employeur : le SIRET remplit aussi le représentant, l'adresse, le code APE et l'URSSAF (déduite du département, à vérifier).",
        href: "/equipe/employeur",
      },
    ],
    fixes: ["Enregistrer les mentions employeur n'efface plus l'adresse du siège de la société."],
  },
  {
    version: "0.281.0",
    date: "2026-12-08",
    title: "Ma carte : changer les prix en euros",
    highlights: [
      {
        text: "Dans « Changer tous les prix », choisissez « En € » pour ajouter ou retirer un montant à tous les prix (par exemple +1 €, +2 € ou -0,50 €), en plus du choix en %.",
      },
    ],
  },
  {
    version: "0.280.0",
    date: "2026-12-08",
    title: "Marketing › Google : avis, actualités avec vos photos, référencement",
    highlights: [
      {
        text: "Nouveau sous-menu Google dans Marketing : avis, règles de réponse, actualités, mes photos, référencement et connexion Google, au même endroit.",
        href: "/reputation",
      },
      {
        text: "Un tutoriel pas à pas vous aide à relier votre fiche Google (créer ou revendiquer la fiche, se connecter, choisir l'établissement) ; il disparaît une fois relié.",
        href: "/reputation/google",
      },
      {
        text: "Réponses aux avis : ajoutez des mots-clés par note (par exemple « brunch », « terrasse ») ; ALTAIR les glisse dans la réponse avec le prénom du client.",
        href: "/reputation/reponses",
      },
      {
        text: "Mes photos : déposez vos photos (20 d'un coup si vous voulez) ; chaque actualité Google part avec une photo, jamais deux fois la même avant d'avoir utilisé toutes les autres.",
        href: "/reputation/photos",
      },
      {
        text: "Référencement : 51 sites où inscrire le restaurant, dont les titres-restaurant (Edenred, Pluxee, Swile, Up) et les événements.",
        href: "/referencement#sites",
      },
    ],
  },
  {
    version: "0.279.0",
    date: "2026-12-08",
    title: "Canva dans Ma carte et Affichage",
    highlights: [
      {
        text: "Reliez le compte Canva de votre établissement (un compte gratuit suffit) : un petit tutoriel vous guide, puis il disparaît.",
      },
      {
        text: "« Modifier dans Canva » ouvre votre carte ou votre affiche dans Canva ; le bouton « Retour » de Canva la ramène dans ALTAIR, prête à imprimer.",
      },
      {
        text: "« Créer dans Canva » démarre une carte ou une affiche vierge au bon format (A4, A3, Instagram, story, Facebook, Google).",
      },
    ],
  },
  {
    version: "0.278.0",
    date: "2026-12-08",
    title: "Ma carte : les cartes lourdes passent",
    highlights: [
      {
        text: "Vous pouvez déposer une carte jusqu'à 25 Mo (5 Mo avant) : elle part en plusieurs morceaux et la progression s'affiche.",
      },
      { text: "Les cartes faites sur Canva avec des fondus ou des ombres se lisent sans erreur." },
    ],
  },
  {
    version: "0.277.0",
    date: "2026-12-08",
    title: "Affichage : aperçu des modèles",
    highlights: [
      {
        text: "Chaque modèle d'affiche montre maintenant une petite image de l'affiche (titre, textes, couleurs) : vous voyez le style avant de choisir.",
      },
    ],
  },
  {
    version: "0.276.0",
    date: "2026-12-08",
    title: "Mon espace : l'application salarié complète",
    highlights: [
      {
        text: "L'application « Mon planning » devient « Mon espace » : planning, absences, documents et profil au même endroit, avec des onglets en bas sur téléphone et un menu à gauche sur tablette.",
        href: "/mon-planning",
      },
      {
        text: "Le salarié demande ses congés et ses acomptes, voit son solde, signe ses documents (pastille rouge quand il y en a un à signer) et génère son attestation employeur.",
      },
      {
        text: "Sur tablette, la semaine s'affiche en sept colonnes. Les salariés qui ont l'espace complet gardent un lien vers le planning de l'équipe.",
      },
    ],
  },
  {
    version: "0.275.0",
    date: "2026-12-08",
    title: "Affichage : formats des réseaux et polices au choix",
    highlights: [
      {
        text: "Dans Format, choisissez directement Instagram (carré, portrait, story), Facebook (publication, couverture d'événement) ou Google (actualité de votre fiche) : l'image PNG sort à la bonne taille.",
      },
      {
        text: "12 polices au choix (élégante, condensée, manuscrite, ardoise, rétro…), visibles dès le clic sur l'affiche, et une police différente pour le titre si vous voulez.",
      },
    ],
  },
  {
    version: "0.274.0",
    date: "2026-12-08",
    title: "Marketing : Ma carte",
    highlights: [
      {
        text: "Déposez votre carte en PDF : la mise en page reste la vôtre et chaque texte se modifie à sa place, en cliquant dessus (même taille, même couleur).",
      },
      { text: "Changez tous les prix en un geste (par exemple +3 %, arrondi aux 10 centimes)." },
      {
        text: "Créez vos versions d'hiver et d'été à partir de la même carte, puis téléchargez le PDF prêt à imprimer.",
      },
    ],
  },
  {
    version: "0.273.0",
    date: "2026-12-08",
    title: "Shifts en coupure",
    highlights: [
      {
        text: "Horaires types : ajoutez une coupure (reprise et fin) à un shift prédéfini, par exemple 10h–14h30 puis 18h30–23h. Posé sur le planning, il crée les deux services du jour d'un coup.",
        href: "/planning/modeles",
      },
      { text: "Nouveau shift : bouton « Ajouter une coupure » pour saisir la reprise à la main." },
    ],
    fixes: ["Ajouter un repas à un shift ne change plus sa couleur et ne supprime plus sa note."],
  },
  {
    version: "0.272.0",
    date: "2026-12-08",
    title: "Plannings à signer par semaine ou par mois",
    highlights: [
      {
        text: "Planning › « ✍️ Envoyer à signer » : choisissez une semaine terminée ou un mois entier, cochez les salariés ; chacun reçoit un e-mail pour signer ses horaires en une fois.",
        href: "/planning/signatures",
      },
      {
        text: "Le salarié trace sa signature une seule fois : ensuite il signe d'un bouton, toujours avec la même signature.",
      },
      {
        text: "Chaque signature garde sa preuve (compte, date et heure, adresse IP, appareil, horaires signés), visible sur la fiche du salarié.",
      },
      {
        text: "Le planning montre qui a signé, qui doit re-signer après un changement d'horaires, et propose de relancer.",
      },
      { text: "Documents signés : la date et l'heure de la signature s'affichent sous chaque signature." },
    ],
  },
  {
    version: "0.271.0",
    date: "2026-12-08",
    title: "Vos contrats CDI remplis tout seuls",
    highlights: [
      {
        text: "Les 21 trames de CDI de l'avocat sont intégrées à ALTAIR, une par poste. Une nouvelle version se dépose dans Administration ALTAIR › Contrats.",
      },
      {
        text: "Sur la fiche d'un salarié en CDI (35, 39 ou 42 h), le contrat sort rempli : société, salarié, date d'entrée, poste, niveau-échelon, salaire et durée du travail. En PDF à faire signer en ligne, ou en Word.",
      },
      {
        text: "S'il manque une information (numéro URSSAF, lieu de naissance…), ALTAIR la nomme et ne génère pas le contrat : aucun contrat avec un trou.",
      },
      { text: "Chef de rang passe en Niveau II Échelon 1, comme dans la trame de l'avocat." },
    ],
  },
  {
    version: "0.270.0",
    date: "2026-12-08",
    title: "Affichage : les fonds d'affiche ALTAIR",
    highlights: [
      {
        text: "Dans l'éditeur d'affiche, choisissez un fond préparé par ALTAIR pour votre événement (plusieurs au choix), puis posez vos textes dessus.",
      },
      {
        text: "Glissez un texte ou la photo sur l'aperçu pour le placer où vous voulez ; un voile de couleur réglable garde les textes lisibles.",
      },
      {
        text: "Admin ALTAIR : déposez des fonds par événement et choisissez qui les reçoit (tous, certains types de restaurant ou certains restaurants) ; le type de chaque restaurant se règle sur sa fiche client.",
      },
    ],
  },
  {
    version: "0.269.0",
    date: "2026-12-08",
    title: "Affichage : décrivez votre affiche en une phrase",
    highlights: [
      {
        text: "Écrivez votre affiche comme vous parlez (« soirée match PSG contre OM samedi 21h, pinte à 5 €, fond bleu marine, A3 ») : le modèle, les équipes, la date, l'offre, les couleurs et la taille se règlent seuls, et l'aperçu change à chaque mot que vous modifiez.",
      },
      {
        text: "Vos retouches à la main restent quand vous changez la phrase. ALTAIR ne dessine pas d'image : ajoutez votre photo.",
      },
      {
        text: "Taille libre : largeur × hauteur en centimètres, millimètres ou pixels (1080 × 1350 px pour Instagram : l'image sort au pixel près).",
      },
      { text: "Textes alignés à gauche, centrés, à droite ou justifiés." },
    ],
  },
  {
    version: "0.268.0",
    date: "2026-12-08",
    title: "Acomptes, repas et signature du planning",
    highlights: [
      {
        text: "Application « Mon planning » : un onglet Acompte pour demander un acompte sur le salaire du mois ; la direction l'accepte ou le refuse dans Préparation de la paie.",
        href: "/pointeuse/paie#acomptes",
      },
      {
        text: "Préparation de la paie : acomptes versés et saisies sur salaire (montant, créancier, période) se notent au même endroit.",
      },
      {
        text: "Export du mois pour la comptable : un point orange les jours où le salarié a pris son repas sur place, le nombre de repas du mois, l'acompte et la saisie sur salaire.",
        href: "/planning/export-mois",
      },
      {
        text: "Planning : 🍽️ sur les shifts avec repas, réglable dans la fenêtre du shift ; la ligne « Notes et événements » revient sous les dates.",
      },
      {
        text: "Chaque salarié signe son planning de la semaine dans son application ; le planning montre qui a signé et alerte pour les plannings non signés.",
      },
    ],
  },
  {
    version: "0.267.0",
    date: "2026-12-08",
    title: "HACCP, Commandes et Mon planning : chaque appli avec sa connexion",
    highlights: [
      {
        text: "Sur un téléphone lié à l'HACCP, l'icône Mon planning (ou Commandes) n'ouvre plus l'HACCP : elle demande sa propre connexion, puis s'ouvre sur son application.",
      },
      {
        text: "« Déconnexion » dans une appli (par exemple Mon planning) vous ramène à sa page de connexion ; en vous reconnectant, vous revenez dans cette même appli.",
      },
    ],
    fixes: ["L'icône Mon planning ouvrait l'HACCP sur un téléphone déjà lié à l'HACCP."],
  },
  {
    version: "0.266.0",
    date: "2026-12-08",
    title: "Marketing : vos affiches à imprimer",
    highlights: [
      {
        text: "Le module Marketing revient, en commençant par l'Affichage : 13 modèles d'affiches (soirée match, petit déjeuner, tea time, happy hour, karaoké, brunch, formule, menu et plat du jour, Saint-Valentin, réveillon, fermeture, événement libre).",
      },
      {
        text: "Un match dans deux jours ? Choisissez l'événement, la date et l'heure : l'affiche est prête, il ne reste qu'à changer les équipes et l'offre.",
      },
      {
        text: "Textes, couleurs, tailles et photo se modifient ; les textes s'ajustent seuls à la place, du chevalet de table A6 à l'affiche 50 × 70 cm, en portrait ou en paysage.",
      },
      {
        text: "PDF prêt pour l'imprimeur avec fond perdu (3 ou 5 mm) et traits de coupe, ou planche A4 à découper pour l'imprimante du bureau ; image PNG aussi.",
      },
      { text: "Pour le voir : cochez « Marketing » dans « Modules de votre compte » sur la page d'accueil." },
    ],
  },
  {
    version: "0.264.0",
    date: "2026-12-08",
    title: "Postes HCR sans faute, règles de paie et bande d'heures au jour près",
    highlights: [
      {
        text: "Nouveau contrat ou nouveau salarié : le poste se choisit dans une liste (Salle, Bar, Accueil, Cuisine). Le statut et le niveau-échelon HCR se remplissent tout seuls et ne peuvent plus être modifiés ; le taux horaire minimum est proposé.",
      },
      {
        text: "Export du mois pour la comptable : tous les codes d'absence (AM arrêt maladie, AT, MP, grève, mise à pied, enfant malade…) et une dernière page « Règles de paie » qui dit, pour chaque absence du mois, comment la traiter (carence, maintien de salaire, déclaration sous 48 h…).",
        href: "/planning/export-mois",
      },
      {
        text: "Bande d'heures : le détail jour par jour de chaque semaine, et les soldes convertis en journées de 8 h (+9h = 1 j 1h).",
        href: "/planning/bande-heures",
      },
      { text: "Fiche salarié : le bloc « Notes internes » en bas a été retiré." },
    ],
  },
  {
    version: "0.263.0",
    date: "2026-12-08",
    title: "HACCP : réceptions sur l'accueil, photo au nettoyage, accès contrôleur",
    highlights: [
      {
        text: "Une grande tuile « Contrôle à réception » sur l'accueil HACCP : elle compte les livraisons attendues aujourd'hui d'après vos commandes et celles déjà contrôlées.",
        href: "/haccp",
      },
      {
        text: "Plan de nettoyage : vous pouvez ajouter une photo (facultative) à chaque poste coché. Elle est gardée avec le nettoyage et ne se modifie plus.",
        href: "/haccp/nettoyage",
      },
      {
        text: "Contrôle d'hygiène : créez un lien avec QR code pour le contrôleur. Il voit seulement le HACCP de la période choisie, en lecture seule, et télécharge le PDF scellé. Vous coupez l'accès quand vous voulez.",
        href: "/haccp/controleur",
      },
    ],
  },
  {
    version: "0.262.0",
    date: "2026-12-08",
    title: "Masquer une référence fournisseur restaurant par restaurant",
    highlights: [
      {
        text: "Mercuriales › Références fournisseurs : « Masquer… » permet de choisir les restaurants pour lesquels ce prix est masqué dans Commander ; les autres continuent de le voir.",
        href: "/achats/mercuriales?vue=references",
      },
      { text: "Un restaurant qui reçoit ce prix plus tard le reçoit déjà masqué s'il est coché." },
    ],
  },
  {
    version: "0.261.0",
    date: "2026-12-07",
    title: "Réception produit par produit",
    highlights: [
      {
        text: "À la réception, touchez un produit : une fenêtre montre la quantité commandée et reçue (− et +), le prix commandé et reçu, et un commentaire. Ce qui manque ou coûte plus cher passe en rouge.",
        href: "/achats/receptions",
      },
      {
        text: "Les écarts arrivent directement dans la demande d'avoir de la réception, à valider et envoyer en un clic.",
      },
    ],
  },
  {
    version: "0.260.0",
    date: "2026-12-07",
    title: "Commander : seulement les jours où le fournisseur peut livrer",
    highlights: [
      {
        text: "Au panier, chaque fournisseur affiche son rythme : « commande lun. pour mar., jeu. pour ven., avant 21 h ».",
        href: "/achats/catalogue",
      },
      {
        text: "Le choix de la date ne propose que les jours où la livraison est possible si vous commandez maintenant ; les autres sont barrés.",
      },
      { text: "Une date impossible est refusée, avec la première livraison possible." },
    ],
  },
  {
    version: "0.259.0",
    date: "2026-12-07",
    title: "Base Achats : détail de chaque prix et restaurants autorisés",
    highlights: [
      {
        text: "Admin ALTAIR › Base Achats : chaque prix d'un fournisseur se modifie en détail (prix HT, conditionnement, contenu, poids ou volume en L, cl, kg ou g).",
      },
      { text: "Pour chaque prix, choisissez les restaurants qui peuvent l'utiliser : tous, ou seulement ceux cochés." },
      {
        text: "Familles : un menu des familles existantes ; une famille mal écrite ou en double est ramenée à la bonne.",
      },
    ],
  },
  {
    version: "0.258.0",
    date: "2026-12-07",
    title: "Plus de zoom sur téléphone et tablette",
    highlights: [
      {
        text: "Sur téléphone et tablette, ALTAIR ne se zoome plus : ni en pinçant à deux doigts, ni en touchant deux fois l'écran, ni en touchant un champ à remplir. L'écran reste fixe, comme une application.",
      },
    ],
  },
  {
    version: "0.257.0",
    date: "2026-12-07",
    title: "Commander sur téléphone : panier visible et pages de 50",
    highlights: [
      { text: "Sur téléphone, « Voir mon panier » reste au-dessus de la barre du bas.", href: "/achats/catalogue" },
      {
        text: "Commander s'affiche par pages de 50 produits dans chaque catégorie (Précédent, numéro de page, Suivant) : la liste est bien plus rapide.",
        href: "/achats/catalogue",
      },
      {
        text: "Mercuriales : catégories et pages de 50 dans Produits et Références fournisseurs.",
        href: "/achats/mercuriales",
      },
    ],
    fixes: ["Les photos des produits s'affichent sur la tablette Achats (elles apparaissaient avec un « ? »)."],
  },
  {
    version: "0.256.0",
    date: "2026-12-07",
    title: "Un e-mail par accès salarié avec l'application à installer",
    highlights: [
      {
        text: "Fiche salarié › Accès : quand vous cochez un accès (Mon planning, Espace salarié, HACCP, RH et planning), le salarié reçoit un e-mail pour cet accès avec le lien de l'application à installer sur son téléphone et la marche à suivre (iPhone et Android).",
        href: "/equipe",
      },
      {
        text: "À côté de chaque accès, le lien de l'application remplace le descriptif : vous pouvez aussi le copier et l'envoyer vous-même.",
      },
      { text: "Un accès déjà ouvert ne renvoie pas d'e-mail." },
    ],
  },
  {
    version: "0.255.0",
    date: "2026-12-07",
    title: "Inventaire chiffré : liquide, solide alimentaire, non alimentaire",
    highlights: [
      {
        text: "Chaque inventaire donne quatre totaux : complet, liquide (boissons), solide alimentaire et solide non alimentaire (produits ménagers, entretien), d'après la catégorie de la fiche produit.",
        href: "/stocks/inventaires",
      },
      { text: "Pendant le comptage, filtres par groupe et chiffrage estimé en direct." },
      { text: "Fiche produit : quatre catégories claires au lieu de la liste comptable." },
    ],
  },
  {
    version: "0.254.0",
    date: "2026-12-07",
    title: "Nouveautés rangées par palier et par page",
    highlights: [
      {
        text: "Les versions sont regroupées par palier de dix (0.250 à 0.259, 0.240 à 0.249…) : un bloc par palier, qui s'ouvre d'un clic.",
        href: "/nouveautes",
      },
      { text: "10 paliers par page, avec « Précédent », le numéro de page et « Suivant », comme dans Commander." },
    ],
  },
  {
    version: "0.253.0",
    date: "2026-12-07",
    title: "Icônes des modules : HACCP, Achats et Planning bien séparés",
    highlights: [
      {
        text: "Un même téléphone peut être lié à la fois à HACCP et à Achats : scanner le QR code HACCP n'envoie plus sur Commandes, et chaque icône de l'écran d'accueil s'ouvre sur son module.",
      },
      {
        text: "Arrivé sur un module depuis le menu, la page se recharge une fois sur téléphone : « Sur l'écran d'accueil » crée bien l'icône de ce module, pas celle de la page précédente.",
      },
    ],
    fixes: ["Le QR code d'appairage HACCP renvoyait sur Achats quand le téléphone était déjà lié à Achats."],
  },
  {
    version: "0.252.0",
    date: "2026-12-07",
    title: "HACCP : prélèvements laboratoire",
    highlights: [
      {
        text: "Nouveau registre « Prélèvements laboratoire » dans Registres et réglages : notez chaque passage du laboratoire (date, prélèvements, résultat) et joignez le rapport ou le dossier du passage (photo ou PDF).",
        href: "/haccp/laboratoire",
      },
      {
        text: "Déposez le contrat du laboratoire comme pour les nuisibles ; ALTAIR indique le prochain passage attendu.",
      },
    ],
  },
  {
    version: "0.251.0",
    date: "2026-12-07",
    title: "Inviter un membre avec ses rôles par module",
    highlights: [
      {
        text: "Administration › Inviter un membre : pour chaque module (HACCP, RH & Planning, Achats), choisissez « Aucun », « Lecture seule » ou « Lecture et modification ». Une même personne peut avoir plusieurs rôles.",
        href: "/administration",
      },
      {
        text: "La personne ne voit que ses modules : les autres n'apparaissent ni dans son menu ni sur son téléphone, et en lecture seule elle consulte sans rien pouvoir changer.",
      },
      {
        text: "Les rôles se changent à tout moment avec « Modifier l'accès ». Les rôles complets (directeur, comptable…) restent possibles.",
      },
    ],
  },
  {
    version: "0.250.0",
    date: "2026-12-07",
    title: "Réception automatique : avoir, écart de prix et températures",
    highlights: [
      {
        text: "Une livraison avec un écart (produit manquant, prix plus cher que prévu) crée toute seule la demande d'avoir, avec la photo du bon de livraison.",
        href: "/achats/avoirs",
      },
      {
        text: "« Envoyer au fournisseur » : la demande part d'un clic depuis l'adresse du restaurant, avec le bon de livraison joint.",
      },
      {
        text: "Erreur de prix : prix mercuriale, prix du BL et différence calculée automatiquement sur chaque ligne de l'avoir.",
      },
      {
        text: "À la réception, la température de chaque produit frais ou surgelé se relève directement ; elle arrive dans le registre HACCP.",
      },
    ],
  },
  {
    version: "0.249.0",
    date: "2026-12-07",
    title: "HACCP : plusieurs photos, documents nuisibles, module allégé",
    highlights: [
      {
        text: "Traçabilité : plusieurs photos par étiquette (appareil photo ou galerie). Sur chaque étiquette enregistrée, ajoutez-en d'autres ou retirez-en autant que vous voulez.",
        href: "/haccp/tracabilite",
      },
      {
        text: "Nuisibles : joignez le bon du passage (photo ou PDF) en notant un passage ou plus tard, et déposez votre contrat de dératisation dans « Contrat du prestataire ».",
        href: "/haccp/nuisibles",
      },
      {
        text: "Retirés de l'HACCP : Actions correctives, Rappels de produits, Qualité des plats et la température du camion à la livraison. Ce qui a déjà été enregistré est gardé.",
      },
    ],
  },
  {
    version: "0.248.0",
    date: "2026-12-07",
    title: "Pointeuse : la caméra autorisée une seule fois",
    highlights: [
      {
        text: "Sur la tablette de pointage, la caméra reste prête entre deux pointages : l'autorisation n'est plus redemandée à chaque photo.",
        href: "/pointeuse/borne",
      },
      {
        text: "Si la tablette la redemande encore, réglez la caméra sur « Autoriser » pour ALTAIR dans le navigateur (Safari sur iPad, Chrome sur Android).",
      },
    ],
  },
  {
    version: "0.247.0",
    date: "2026-12-07",
    title: "Export PDF et Excel dans la paie, fériés et dates importantes au planning",
    highlights: [
      {
        text: "Préparation de la paie : « Export PDF » et « Export Excel » du mois, avec le même tableau que l'export pour la comptable (heures du contrat, codes colorés, totaux, légende).",
        href: "/pointeuse/paie",
      },
      {
        text: "Planning : sous chaque jour, les jours fériés, les vacances scolaires de votre zone et les dates importantes (Saint-Valentin, fête des mères, réveillons, changements d'heure…).",
        href: "/planning",
      },
      { text: "La ligne « Notes et événements » est retirée du planning." },
    ],
  },
  {
    version: "0.244.0",
    date: "2026-12-06",
    title: "HACCP : températures négatives sur iPhone",
    highlights: [
      {
        text: "Le clavier de l'iPhone n'a pas de touche « − » : pour un congélateur, le « − » est déjà écrit dans le champ, il suffit de taper les chiffres (« −21,5 »). Le bouton ± à côté change le signe.",
        href: "/haccp/releves",
      },
      { text: "Même bouton ± au contrôle à réception (camion et produits) et aux températures produit." },
    ],
  },
  {
    version: "0.243.0",
    date: "2026-12-06",
    title: "Modifier le planning des jours et mois passés",
    highlights: [
      {
        text: "Planning : un clic sur la semaine affichée ouvre un calendrier pour aller directement à n'importe quelle date, passée ou à venir.",
        href: "/planning",
      },
      {
        text: "Les shifts déjà validés se modifient, se déplacent et se suppriment directement, comme les autres : les nouveaux horaires deviennent les heures réelles, et chaque changement est noté au journal.",
      },
      {
        text: "Compteurs, bande d'heures, préparation de la paie et export du mois se mettent à jour tout seuls. Un mois clos reste verrouillé.",
      },
    ],
  },
  {
    version: "0.242.0",
    date: "2026-12-06",
    title: "Base Achats rapide et Achats de tous les établissements",
    highlights: [
      {
        text: "Admin ALTAIR › Base Achats s'ouvre tout de suite : 20 produits par page, des catégories pour naviguer d'un clic, et « Modifier » ouvre un seul produit à la fois.",
        href: "/plateforme/achats",
      },
      {
        text: "Admin ALTAIR : nouveaux onglets Commandes, Avoirs et Fiches techniques, avec les données de tous les établissements inscrits, filtrables par établissement.",
      },
      {
        text: "Admin ALTAIR › Base Achats s'ouvre tout de suite : 20 produits par page, des catégories pour naviguer d'un clic, et « Modifier » ouvre un seul produit à la fois.",
        href: "/plateforme/achats",
      },
      {
        text: "Admin ALTAIR : nouveaux onglets Commandes, Avoirs et Fiches techniques, avec les données de tous les établissements inscrits, filtrables par établissement.",
        href: "/plateforme/commandes",
      },
      { text: "Le menu Achats du compte ALTAIR montre les établissements et la centrale d'achat, sans « Commander »." },
    ],
  },
  {
    version: "0.241.0",
    date: "2026-12-06",
    title: "Bande d'heures : le lissage des heures sur l'année",
    highlights: [
      {
        text: "Planning, menu « ⋯ », « Bande d'heures » : activez-la pour votre restaurant. Chaque salarié est payé sur son contrat ; chaque semaine, l'écart entre ses heures et son contrat s'ajoute à son compteur, remis à 0 au 1er janvier.",
        href: "/planning/bande-heures",
      },
      {
        text: "Pour chaque salarié : base, heures réalisées, écart et solde cumulé, semaine par semaine. Le solde s'affiche aussi sur le planning à côté du nom.",
      },
      {
        text: "Nouveau repos « RB » (récupération bande d'heures) pour faire baisser un compteur positif ; à partir du 1er novembre, ALTAIR indique les jours de RB à poser avant le 1er janvier.",
      },
      {
        text: "La préparation de la paie et l'export du mois pour la comptable en tiennent compte (heures sup du contrat seulement, colonne « Bande d'heures »).",
      },
    ],
  },
  {
    version: "0.240.0",
    date: "2026-12-06",
    title: "Export du mois pour la comptable : un tableau sur une page",
    highlights: [
      {
        text: "L'export du mois (Planning, menu « ⋯ ») tient maintenant dans un seul tableau : les salariés groupés par poste à gauche, une case par jour du 1er à la fin du mois.",
        href: "/planning",
      },
      {
        text: "Chaque case dit tout en un coup d'œil : les heures du jour travaillé, « R » pour le repos hebdomadaire, « MA » pour un arrêt maladie, « CP » pour un congé payé… avec une couleur par type et une légende en bas de page.",
      },
    ],
  },
  {
    version: "0.239.0",
    date: "2026-12-06",
    title: "Photos des produits sans fond",
    highlights: [
      {
        text: "Admin ALTAIR › Base Achats : « Détourer les photos » retire le fond de chaque photo de produit, sur le serveur ALTAIR. Les vignettes montrent le produit entier sur fond blanc.",
      },
    ],
  },
  {
    version: "0.238.0",
    date: "2026-12-06",
    title: "Mercuriales à jour pour tous les restaurants",
    highlights: [
      {
        text: "Déposez la mercuriale d'un fournisseur de la Base Achats : ses prix sont mis à jour dans la base et chez tous les restaurants, sans doublon.",
      },
      {
        text: "Un produit est reconnu par la référence du fournisseur ou sa désignation ; une référence changée reprend le même prix au lieu d'en créer un second.",
      },
    ],
  },
  {
    version: "0.237.0",
    date: "2026-12-06",
    title: "« Mon planning » : les documents du salarié",
    highlights: [
      {
        text: "Application « Mon planning » : nouvel onglet Documents. Le salarié voit et télécharge son contrat, ses fiches de paie et ses autres documents.",
      },
      {
        text: "Il peut aussi envoyer un document (arrêt maladie, pièce d'identité…) en PDF ou en photo : il arrive sur sa fiche et vous êtes prévenu.",
      },
    ],
  },
  {
    version: "0.236.0",
    date: "2026-12-06",
    title: "Achats : juste l'essentiel pour les restaurants",
    highlights: [
      {
        text: "Les restaurants gardent Commander, Commandes, Réceptions (photo du bon de livraison et contrôle), Demandes d'avoir, Inventaires et Fiches techniques.",
      },
      { text: "Produits et stock, factures, déclarations et réglages sont gérés par l'équipe ALTAIR." },
    ],
  },
  {
    version: "0.235.0",
    date: "2026-12-06",
    title: "Application « Mon planning » pour les salariés",
    highlights: [
      {
        text: "Fiche du salarié › Planification et accès : cochez « Mon planning » et choisissez son mot de passe. Il se connecte avec son e-mail et ce mot de passe, et ne voit que son planning, rien d'autre.",
        href: "/equipe",
      },
      {
        text: "Sur son téléphone, il ouvre altair.klencio.fr/mon-planning puis ajoute l'icône « Mon planning » sur l'écran d'accueil : sa semaine, jour par jour, ses horaires et ses absences.",
      },
      { text: "Mot de passe oublié : « Changer le mot de passe » sur sa fiche ; il est déconnecté de ses appareils." },
    ],
  },
  {
    version: "0.234.0",
    date: "2026-12-06",
    title: "Admin ALTAIR : équipe par module et inventaires de tous les comptes",
    highlights: [
      {
        text: "Admin ALTAIR › Équipe : invitez une personne par e-mail et cochez son pôle (HACCP, RH & Planning, Achats).",
      },
      {
        text: "Chaque pôle voit seulement les clients de son module et peut se connecter sur leur compte pour les aider ; le pôle Achats gère aussi la Base Achats. Vous gardez tout.",
      },
      {
        text: "Admin ALTAIR › Inventaires : les inventaires de tous les comptes, par client et établissement, à ouvrir en lecture.",
      },
      {
        text: "Le compte administrateur n'a plus besoin de restaurant : sans établissement, l'accueil ouvre directement l'Admin ALTAIR.",
      },
      {
        text: "Admin ALTAIR › Équipe : invitez une personne par e-mail et cochez son pôle (HACCP, RH & Planning, Achats).",
        href: "/plateforme/equipe",
      },
      {
        text: "Chaque pôle voit seulement les clients de son module et peut se connecter sur leur compte pour les aider ; le pôle Achats gère aussi la Base Achats. Vous gardez tout.",
      },
      {
        text: "Admin ALTAIR › Inventaires : les inventaires de tous les comptes, par client et établissement, à ouvrir en lecture.",
        href: "/plateforme/inventaires",
      },
      {
        text: "Le compte administrateur n'a plus besoin de restaurant : sans établissement, l'accueil ouvre directement l'Admin ALTAIR.",
      },
    ],
  },
  {
    version: "0.233.0",
    date: "2026-12-06",
    title: "Achats plus simple pour les restaurants",
    highlights: [
      {
        text: "Fournisseurs, mercuriales et meilleur prix sont gérés par l'équipe ALTAIR ; les restaurants commandent, reçoivent, font leurs inventaires et leurs fiches techniques.",
      },
    ],
  },
  {
    version: "0.232.0",
    date: "2026-12-06",
    title: "Site plus rapide",
    highlights: [
      { text: "Les photos des produits s'affichent tout de suite, même juste après une mise à jour d'ALTAIR." },
      { text: "La page HACCP s'ouvre plus vite, et les pages apparaissent sans attendre la fin d'une animation." },
    ],
  },
  {
    version: "0.231.0",
    date: "2026-12-06",
    title: "Fournisseurs de la Base Achats choisis par client",
    highlights: [
      {
        text: "Admin ALTAIR › fiche d'un client : cochez les fournisseurs de la Base Achats qu'il reçoit ; il ne voit plus que ceux-là, avec leurs prix et leurs produits.",
      },
    ],
  },
  {
    version: "0.230.0",
    date: "2026-12-06",
    title: "Compte administrateur ALTAIR",
    highlights: [
      {
        text: "Admin ALTAIR : le crayon à côté du nom d'un client le renomme (par exemple votre société « TEST » en « ALTAIR »).",
        href: "/plateforme",
      },
      {
        text: "Votre profil indique « Administrateur : tous les clients, tous les accès » ; le menu affiche « Compte ALTAIR » au lieu de « Société de test ».",
      },
    ],
  },
  {
    version: "0.229.0",
    date: "2026-12-06",
    title: "Famille du produit en un geste, logos fournisseurs expliqués",
    highlights: [
      { text: "Fiche produit : choisissez la famille dans une liste sous la photo, c'est enregistré tout de suite." },
      {
        text: "Fournisseurs › Trouver les logos dit maintenant ce qu'il a trouvé, et pour quels fournisseurs il faut déposer le logo à la main.",
        href: "/fournisseurs",
      },
    ],
  },
  {
    version: "0.228.0",
    date: "2026-12-06",
    title: "La meilleure offre toujours en premier",
    highlights: [
      {
        text: "Offres fournisseurs et Comparatif : les offres sont rangées du prix au kilo (ou au litre, à la pièce) le plus bas au plus haut ; la meilleure est en tête.",
      },
    ],
  },
  {
    version: "0.227.0",
    date: "2026-12-06",
    title: "Base Achats commune : fournisseurs et prix partagés",
    highlights: [
      {
        text: "Admin ALTAIR › Base Achats › Fournisseurs et prix : la base partage aussi les fournisseurs (franco, jours de livraison, heure limite, e-mails des commandes) et leurs prix.",
        href: "/plateforme/achats?vue=fournisseurs",
      },
      {
        text: "Vos exports fournisseurs, planning et références remplissent la base d'un coup ; chaque nouveau restaurant Achats reçoit tout dès l'inscription.",
      },
      {
        text: "Une mise à jour arrive chez tous les abonnés, sans toucher un franco ou un prix qu'un restaurant a négocié.",
      },
    ],
  },
  {
    version: "0.226.0",
    date: "2026-12-06",
    title: "Base Achats commune pour tous les nouveaux restaurants",
    highlights: [
      {
        text: "Admin ALTAIR › Base Achats : la liste de produits que reçoit chaque nouveau restaurant abonné Achats, rangée par famille. Ajoutez, modifiez, masquez, supprimez, ou mettez-la à jour depuis vos exports.",
        href: "/plateforme/achats",
      },
      {
        text: "Une mise à jour de la base arrive chez tous les abonnés, sans écraser un produit qu'un restaurant a modifié ou déjà utilisé.",
      },
      { text: "Un responsable des achats peut gérer cette base sans aucun autre accès à l'administration." },
    ],
  },
  {
    version: "0.225.0",
    date: "2026-12-06",
    title: "Import : bonnes unités, colis, planning fournisseurs et nouveau bon de commande",
    highlights: [
      {
        text: "Vos exports « produits » et « références » se lisent maintenant avec les bonnes unités : prix au kg, au litre, à la pièce ou à la bouteille, et le colis (colis de 2,8 kg, caisse de 6…). Déposez-les ensemble dans Fournisseurs › Importer.",
        href: "/fournisseurs/importer",
      },
      {
        text: "Chaque fournisseur garde son propre colis pour un même produit : dans Commandes, le prix à l'unité s'affiche en gros, le prix du colis en dessous, et vous commandez dans le bon colis.",
        href: "/achats/catalogue",
      },
      {
        text: "À l'import, « Remplacer l'ancienne mercuriale » retire les anciens prix de ces fournisseurs : seule la nouvelle mercuriale reste dans Commandes.",
        href: "/fournisseurs/importer",
      },
      {
        text: "Votre planning fournisseurs s'importe aussi : jour et heure limite de commande, franco, cas particulier et jours de livraison de chacun, puis s'affiche par pôle (Cuisine, Boisson, Divers) et par famille.",
        href: "/fournisseurs?vue=planning",
      },
      {
        text: "Nouveau bon de commande PDF aux couleurs d'ALTAIR : livré à, facturé à, fournisseur, colisage, quantité et unité facturées.",
      },
    ],
    fixes: [
      "Les produits importés « à la pièce » par erreur sont corrigés en réimportant le fichier (tant qu'ils n'ont encore servi dans aucune commande, facture ou fiche technique).",
    ],
  },
  {
    version: "0.224.0",
    date: "2026-12-06",
    title: "Une icône par module sur l'écran d'accueil",
    highlights: [
      {
        text: "HACCP, Achats, Planning et Pointeuse s'installent chacun avec sa propre icône (le logo ALTAIR à la couleur du module) : ouvrez la page du module dans Safari ou Chrome, puis « Partager › Sur l'écran d'accueil » (iPhone) ou « ⋮ › Ajouter à l'écran d'accueil » (Android). Chaque icône s'ouvre directement sur son module.",
        href: "/haccp",
      },
      {
        text: "Si la connexion a expiré, après vous être reconnecté vous revenez sur le module de l'icône, plus sur l'accueil.",
      },
    ],
  },
  {
    version: "0.223.0",
    date: "2026-12-06",
    title: "Mercuriale : un produit supprimé disparaît de Commandes, masquer le plus cher",
    highlights: [
      {
        text: "Dans Achats › Mercuriales (vue Références), « Masquer » retire une ligne de Commandes sans la supprimer : quand deux fournisseurs vendent le même produit, masquez le plus cher et seul l'autre reste proposé.",
        href: "/achats/mercuriales?vue=references",
      },
    ],
    fixes: [
      "Un produit retiré de la mercuriale d'un fournisseur (ou toute sa mercuriale) n'est plus proposé chez lui dans Commandes, y compris pour ce qui avait déjà été supprimé.",
    ],
  },
  {
    version: "0.222.0",
    date: "2026-12-06",
    title: "Planning : export du mois pour la comptable",
    highlights: [
      {
        text: "Dans le planning, menu « ⋯ » : choisissez un mois et obtenez un PDF à envoyer à votre comptable. Une page de récapitulatif (jours travaillés, heures, repos, absences par salarié), puis une page par salarié avec chaque jour du mois : horaires, pause, heures, repos, congés et autres absences.",
        href: "/planning",
      },
      {
        text: "Vous pouvez l'envoyer avant la fin du mois (le 27 par exemple) : les jours à venir reprennent le planning prévu, et le PDF l'indique. Les heures d'un shift validé sont les heures réelles (marquées d'une étoile).",
      },
    ],
  },
  {
    version: "0.221.0",
    date: "2026-12-06",
    title: "Fiches techniques rangées par catégorie, avec photo",
    highlights: [
      {
        text: "Vos fiches techniques sont rangées par catégorie avec une icône : sauces et condiments, entrées, salades, plats, pizzas, pâtes, crêpes, viennoiseries, desserts, boissons… Touchez une catégorie pour n'afficher qu'elle.",
        href: "/menus",
      },
      {
        text: "Rien à trier : chaque fiche se range toute seule d'après son nom (« Pizza margherita » va dans Pizzas). Vous pouvez choisir une autre catégorie sur la fiche.",
      },
      {
        text: "Les catégories se renomment, changent d'icône, se réordonnent ; ajoutez les vôtres.",
        href: "/menus/categories",
      },
      { text: "Ajoutez la photo du plat dès la création de la fiche ; elle apparaît sur la carte de la fiche." },
    ],
  },
  {
    version: "0.220.0",
    date: "2026-12-06",
    title: "Planning : déplacer ou dupliquer en glissant",
    highlights: [
      {
        text: "Quand vous glissez un shift, un repos ou un congé sur une autre case du planning, ALTAIR vous demande « Déplacer » ou « Dupliquer ». Avec Alt ou Ctrl enfoncé, il duplique directement.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.219.0",
    date: "2026-12-06",
    title: "Espace administrateur ALTAIR",
    highlights: [
      {
        text: "Admin ALTAIR : tous vos clients sur une page (recherche, établissements, comptes, dernière connexion, état).",
        href: "/plateforme",
      },
      {
        text: "Fiche d'un client : ses établissements et ses comptes, « Se connecter » pour l'aider depuis son compte, Suspendre, Supprimer.",
      },
      {
        text: "Pendant une assistance, un bandeau bleu rappelle le client ouvert ; « Quitter » vous ramène à l'administration. Tout est inscrit au journal du client.",
      },
      { text: "Supprimer un client efface toutes ses données (nom à retaper) ; son journal d'audit est gardé." },
    ],
  },
  {
    version: "0.217.0",
    date: "2026-12-06",
    title: "Supprimer la mercuriale d'un fournisseur depuis sa fiche",
    highlights: [
      {
        text: "Sur la fiche d'un fournisseur, le bouton « Supprimer toute la mercuriale » retire tous ses prix en une fois. Les commandes, réceptions et factures passées restent intactes.",
        href: "/fournisseurs",
      },
      {
        text: "Dans Achats › Mercuriales, choisir un fournisseur dans la liste affiche aussitôt le bouton « Supprimer toute la mercuriale ».",
        href: "/achats/mercuriales",
      },
    ],
  },
  {
    version: "0.216.1",
    date: "2026-12-06",
    title: "Correction de l'onglet Congés de la fiche salarié",
    highlights: [
      {
        text: "L'onglet « Congés et Absences » de la fiche d'un salarié s'affiche de nouveau (il affichait « Une erreur est survenue »).",
        href: "/equipe",
      },
    ],
    fixes: [
      "Onglet « Congés et Absences » de la fiche salarié : les compteurs de congés et de repos s'affichent, un solde négatif reste en rouge.",
    ],
  },
  {
    version: "0.216.0",
    date: "2026-12-05",
    title: "Bon de commande PDF et import de vos fournisseurs",
    highlights: [
      {
        text: "Chaque commande validée part au fournisseur avec son bon de commande en PDF, à la ou aux adresses « commandes » de sa fiche. Le PDF se télécharge aussi depuis la commande.",
      },
      {
        text: "Importez d'un coup vos fournisseurs et vos articles depuis votre ancien logiciel ou un tableau : adresses de commande, minimum, frais, prix et conditionnements sont placés tout seuls.",
        href: "/fournisseurs/importer",
      },
      { text: "Le logo de chaque fournisseur est cherché sur son propre site.", href: "/fournisseurs" },
    ],
  },
  {
    version: "0.215.0",
    date: "2026-12-05",
    title: "Un planning de la semaine plus simple, tout se fait sur la grille",
    highlights: [
      {
        text: "Le planning de la semaine tient en un écran : établissement, recherche d'un collaborateur, semaine, équipes, notes, shifts non assignés et, pour chacun, heures prévues, réalisées, écart au contrat, compteur et repos compensateur.",
        href: "/planning",
      },
      {
        text: "Glissez un shift, un repos ou un congé vers un autre jour ou un autre collaborateur. Un clic sur un shift le modifie sur place, le bouton + d'une case ouvre un volet « Nouveau shift / Nouvelle absence » (plusieurs collaborateurs, plusieurs jours, pauses, repas, notes).",
      },
      {
        text: "« Sélectionner » permet de cocher plusieurs shifts et de les supprimer d'un coup. L'icône statistiques ouvre les heures, coûts et productivité sans quitter la grille.",
      },
    ],
  },
  {
    version: "0.214.0",
    date: "2026-12-05",
    title: "Commander comme sur une boutique en ligne",
    highlights: [
      {
        text: "Le module Achats a son menu en sections (Opérations, Achats, Recettes, Paramètres). Pour commander : filtre par fournisseur, familles avec icône, grandes images et votre panier toujours visible à droite.",
        href: "/achats/catalogue",
      },
      {
        text: "Dans le panier, choisissez la date de livraison de chaque fournisseur avant de valider, ajoutez un commentaire et les produits recommandés.",
      },
      {
        text: "Mettez votre propre photo sur un produit depuis sa fiche, et supprimez une ligne ou toute la mercuriale d'un fournisseur.",
        href: "/achats/mercuriales",
      },
      { text: "Inventaires et Déclarations (pertes) avec onglets et un bouton pour en créer un nouveau." },
    ],
  },
  {
    version: "0.213.0",
    date: "2026-12-05",
    title: "Chaque tablette reste dans son module",
    highlights: [
      {
        text: "Une tablette ou un téléphone lié à HACCP, à la Pointeuse ou aux Achats n'affiche que ce module : aucun lien vers un autre module, et une adresse tapée à la main ramène à l'accueil du module.",
      },
      {
        text: "Les tablettes et téléphones se gèrent depuis votre compte uniquement : un appareil lié ne peut plus en ajouter ni en retirer.",
      },
    ],
  },
  {
    version: "0.212.0",
    date: "2026-12-05",
    title: "Fiche salarié refaite : contrats, temps de travail, documents",
    highlights: [
      {
        text: "En cliquant sur un salarié : une carte en haut avec ses initiales, son rôle, « Supervise N personnes », les dates et le type de contrat, l'établissement, l'équipe et le responsable hiérarchique, puis six onglets.",
        href: "/equipe",
      },
      {
        text: "Contrats : le contrat en cours avec un menu Actions (afficher le détail, déclarer un changement par avenant ou rectification, terminer le contrat), l'historique des contrats et avenants, la mutuelle (ou la dispense) et les indemnités de transport.",
      },
      {
        text: "Temps de travail et disponibilités : les heures travaillées mois par mois, calculées depuis le planning et la pointeuse, et les jours où la personne est disponible.",
      },
      {
        text: "Documents : tous les documents dans un tableau avec filtre et recherche, « Ajouter un document » pour générer un contrat, un avenant, une attestation… à partir de la fiche ou pour importer un fichier, et les bulletins de paie à part.",
      },
    ],
  },
  {
    version: "0.211.0",
    date: "2026-12-05",
    title: "Nouveau salarié : adresse proposée automatiquement, bouton SMIC",
    highlights: [
      {
        text: "Adresse du salarié : tapez le début, ALTAIR propose les adresses françaises ; en touchant la bonne, la rue, le code postal et la ville se remplissent tout seuls. La saisie à la main reste possible.",
        href: "/equipe/nouveau",
      },
      {
        text: "Commune de naissance : ALTAIR propose la commune et remplit le département de naissance (utile pour la DPAE) et le pays.",
        href: "/equipe/nouveau",
      },
      {
        text: "Heures du contrat en un geste (35 h, 39 h, 42 h ou autre) juste au-dessus du taux : le salaire mensuel brut se recalcule aussitôt, majorations HCR comprises.",
      },
      {
        text: "Nouveau bouton « SMIC » à côté du taux horaire : il écrit le SMIC en vigueur (12,51 € depuis le 1er décembre 2026) ou le minimum de la grille HCR du niveau et de l'échelon choisis s'il est plus élevé, à la date de début du contrat.",
      },
    ],
  },
  {
    version: "0.210.0",
    date: "2026-12-05",
    title: "La page reste où vous êtes",
    highlights: [
      {
        text: "Changer de semaine, filtrer une liste ou changer d'onglet ne vous ramène plus tout en haut de la page : vous restez là où vous lisiez.",
      },
    ],
  },
  {
    version: "0.209.0",
    date: "2026-12-05",
    title: "HACCP : une photo au contrôle à réception",
    highlights: [
      {
        text: "En contrôlant une livraison, vous pouvez ajouter une photo (bon de livraison, produit, camion). Elle est facultative et reste avec le contrôle.",
        href: "/haccp/receptions/nouvelle",
      },
    ],
  },
  {
    version: "0.208.0",
    date: "2026-12-05",
    title: "Tablettes et téléphones : une page dans chaque module",
    highlights: [
      {
        text: "Chaque module a sa page « Tablettes et téléphones » : HACCP, Pointeuse et Achats. L'ancienne page générale des tablettes disparaît.",
        href: "/haccp/appareils",
      },
      {
        text: "Une tablette ou un téléphone lié aux Achats s'ouvre directement sur les commandes, les réceptions et l'inventaire, sans code ni salarié.",
        href: "/achats/appareils",
      },
    ],
  },
  {
    version: "0.207.0",
    date: "2026-12-05",
    title: "Une page Équipe plus simple",
    highlights: [
      {
        text: "La page Équipe va à l'essentiel : une recherche, cinq filtres et un tableau clair avec le rôle, l'e-mail, le mobile, le rattachement et l'invitation de chacun. L'invitation s'envoie d'un clic.",
        href: "/equipe",
      },
      {
        text: "Recrutement, intégration, formations, entretiens, compétences et le pointage par téléphone sont masqués pour l'instant, et la colonne de gauche est plus étroite.",
      },
    ],
  },
  {
    version: "0.206.0",
    date: "2026-12-05",
    title: "Déposer la mercuriale d'un fournisseur, et tout se range tout seul",
    highlights: [
      {
        text: "Sur la fiche d'un fournisseur, dès sa création : déposez sa mercuriale Excel ou CSV à la souris (ou touchez pour la choisir). Le fichier est lu aussitôt.",
        href: "/fournisseurs",
      },
      {
        text: "Les produits déjà connus prennent leur nouveau prix ; les autres sont proposés à la création avec leur famille, leur unité et leur prix. Vous vérifiez l'aperçu, puis un seul bouton enregistre tout.",
        href: "/fournisseurs",
      },
    ],
  },
  {
    version: "0.205.0",
    date: "2026-12-05",
    title: "Installer ALTAIR en un geste, une administration allégée",
    highlights: [
      {
        text: "La page Administration ne montre plus le journal d'audit, les consultations sensibles ni les fichiers téléchargés : elle garde sociétés, établissements et membres, rangés sans vide. Le journal complet reste accessible par le bouton « Journal d'audit ».",
        href: "/administration",
      },
      {
        text: "En haut de Mon profil, un bouton « Installer sur mon téléphone » remplace la liste d'étapes (Android). Sur iPhone, une seule ligne : Partager, puis « Sur l'écran d'accueil ». Sur ordinateur, un QR code ouvre ALTAIR sur le téléphone.",
        href: "/profil",
      },
    ],
  },
  {
    version: "0.204.0",
    date: "2026-12-05",
    title: "Plan de nettoyage : modifier, supprimer, changer l'ordre",
    highlights: [
      {
        text: "Dans « Modifier le plan de nettoyage », chaque zone et chaque poste a ses flèches pour monter ou descendre, un bouton Modifier et un bouton Supprimer. Ce qui a déjà été nettoyé reste dans le registre.",
        href: "/haccp/nettoyage/plan",
      },
    ],
  },
  {
    version: "0.203.0",
    date: "2026-12-05",
    title: "Achats sur tablette et téléphone : écrans plus simples, images des produits",
    highlights: [
      {
        text: "Chaque produit a maintenant sa photo, trouvée automatiquement d'après son nom : des tomates affichent une vraie photo de tomates. Rien à ajouter à la main ; seuls les logos des fournisseurs restent à déposer.",
        href: "/achats/catalogue",
      },
      { text: "L'encadré « Installez ALTAIR sur votre iPhone » ne s'affiche plus en haut des pages." },
      {
        text: "Sur tablette et téléphone, une barre arrondie en bas de l'écran : Commandes, Réceptions, Menu au centre, Inventaires et Recettes.",
        href: "/achats/accueil",
      },
      {
        text: "Commander : onglets Commander, Panier et Réception, recherche, affichage en liste ou en grille, favoris (cœur), familles avec leur image, et la barre « Voir mon panier » avec le total.",
        href: "/achats/catalogue",
      },
      {
        text: "Réceptions, inventaires et recettes en grandes cartes classées par date, avec le montant et l'état en un coup d'œil.",
        href: "/achats/receptions",
      },
    ],
  },
  {
    version: "0.202.0",
    date: "2026-12-05",
    title: "Nouveau design avec le logo ALTAIR",
    highlights: [
      {
        text: "Le nouveau logo (l'aigle tricolore) est partout : sur le site, dans l'onglet du navigateur et sur l'icône de l'application installée sur le téléphone.",
      },
      {
        text: "Un design plus simple et plus aéré : fond ivoire, bleu marine et une touche de rouge, nouvelle police pour les titres, une petite couleur par catégorie (HACCP en vert, RH & Planning en violet, Achats en orange…).",
      },
      {
        text: "Les catégories sont maintenant en haut de l'écran, et les pages de la catégorie choisie dans la colonne de gauche. Recherche, « Une idée ? », notifications, nouveautés, démonstration et changement de restaurant sont juste sous le logo.",
      },
      { text: "Quand une page met du temps à s'afficher, le logo ALTAIR apparaît avec une barre de chargement." },
      {
        text: "Plus simple : chaque compte ne voit que ses modules et l'Administration. La boîte à idées, la recherche, la configuration guidée, « Mon espace », « Bien démarrer avec ALTAIR » et le slogan sont retirés ; Automatisations, Conformité, Documents, Maintenance, Intégrations et les menus de la carte sont masqués (les fiches techniques restent dans Achats) pour l'instant (rien n'est supprimé).",
      },
    ],
  },
  {
    version: "0.201.0",
    date: "2026-12-05",
    title: "Inscription immédiate, sans e-mail de confirmation",
    highlights: [
      {
        text: "Un restaurant qui s'inscrit est créé et activé tout de suite : plus d'e-mail de confirmation ni de lien à ouvrir. Il arrive directement sur son accueil, connecté.",
        href: "/inscription",
      },
      {
        text: "Une adresse e-mail déjà utilisée est signalée clairement à l'inscription : il suffit de se connecter ou d'utiliser « Mot de passe oublié ».",
      },
    ],
  },
  {
    version: "0.200.0",
    date: "2026-12-05",
    title: "Un profil plus simple",
    highlights: [
      {
        text: "Mon profil ne montre plus les listes « Sessions ouvertes » et « Appareils connus » : il garde votre identité, votre mot de passe et votre code de pointage.",
        href: "/profil",
      },
      {
        text: "Vous êtes toujours prévenu à chaque connexion depuis un nouvel appareil. Si ce n'était pas vous, changez votre mot de passe : toutes les autres connexions se ferment aussitôt.",
      },
    ],
  },
  {
    version: "0.199.0",
    date: "2026-12-05",
    title: "Le mode démonstration est retiré",
    highlights: [
      {
        text: "Le bouton « Démonstration » disparaît : ALTAIR n'affiche plus que vos vraies données et l'état réel de vos comptes reliés.",
      },
    ],
  },
  {
    version: "0.198.0",
    date: "2026-12-05",
    title: "HACCP : supprimer un équipement",
    highlights: [
      {
        text: "Dans Équipements, un bouton « Supprimer » retire un frigo ou un congélateur de la liste. S'il a déjà des relevés, ils restent dans vos registres HACCP.",
        href: "/haccp/equipements",
      },
    ],
  },
  {
    version: "0.197.0",
    date: "2026-12-05",
    title: "HACCP : étiquettes retirées, QR code des tablettes corrigé",
    highlights: [
      {
        text: "L'entrée « Étiquettes » n'apparaît plus dans le module HACCP, ni sur la tablette, ni sur les fiches techniques.",
        href: "/haccp",
      },
      {
        text: "Le QR code affiché pour lier une tablette ou un téléphone ouvre maintenant la bonne adresse du site (https://…/tablette), sans erreur.",
        href: "/haccp/appareils",
      },
    ],
  },
  {
    version: "0.196.0",
    date: "2026-12-05",
    title: "Les achats en module à part, sur tablette et téléphone",
    highlights: [
      {
        text: "Commander : tous vos produits en cartes, avec le prix de chaque fournisseur au kilo ou au litre. ALTAIR propose le moins cher qui livre à temps, montre les plats de votre carte qui utilisent le produit, et le panier se range par fournisseur avec sa prochaine livraison, son heure limite et son minimum.",
        href: "/achats/catalogue",
      },
      {
        text: "Une commande validée part toute seule par e-mail au fournisseur (si sa fiche a une adresse et que votre boîte d'envoi est reliée), puis elle vous attend dans Réceptions, jour par jour.",
        href: "/achats/receptions",
      },
      {
        text: "Nouveau fournisseur : tapez son nom ou son SIRET, ALTAIR retrouve sa fiche (SIRET, TVA, adresse). Ajoutez son logo, et consultez le planning de livraison de tous vos fournisseurs.",
        href: "/fournisseurs",
      },
      {
        text: "Mercuriales de chaque fournisseur réunies sur une page, historique de toutes les commandes par date, inventaires en cartes, et une page d'accueil des achats avec des onglets en bas de l'écran comme pour l'HACCP.",
        href: "/achats/accueil",
      },
      {
        text: "Retirés à votre demande : les demandes de prix et l'écran « Commandes du jour ».",
        href: "/achats/commandes",
      },
    ],
  },
  {
    version: "0.195.0",
    date: "2026-12-05",
    title: "Tablette HACCP : ouverte directement, sans code",
    highlights: [
      {
        text: "Une tablette ou un téléphone lié au module HACCP s'ouvre maintenant directement sur l'HACCP de l'établissement : plus de code à taper ni de nom de salarié à choisir.",
        href: "/haccp/appareils",
      },
      {
        text: "La page « Tablettes et téléphones » ne sert plus qu'à ajouter, remplacer ou retirer un appareil.",
        href: "/haccp/appareils",
      },
    ],
  },
  {
    version: "0.194.0",
    date: "2026-12-05",
    title: "Choisir ses modules : HACCP, RH & Planning, Achats",
    highlights: [
      {
        text: "À l'inscription, un restaurant choisit un, deux ou les trois modules : HACCP, RH & Planning, Achats. Chacun a son logiciel et son tableau de bord, et seuls les modules choisis apparaissent.",
        href: "/inscription",
      },
      {
        text: "L'accueil devient « Mes modules » : un bloc par module avec ses écrans du quotidien. La direction peut ajouter ou retirer un module depuis cet accueil ; un module retiré garde ses données.",
        href: "/",
      },
      {
        text: "Le côté Finance et Pilotage (résultat, bénéfice, trésorerie, Pennylane, rapports…) est masqué pour l'instant. Rien n'est supprimé : il reviendra tel quel une fois réactivé.",
      },
    ],
  },
  {
    version: "0.193.0",
    date: "2026-12-05",
    title: "Un HACCP plus clair, sur tablette et sur téléphone",
    highlights: [
      {
        text: "L'accueil HACCP montre en couleurs où tu en es : vert c'est fait, orange c'est commencé, rouge c'est à faire. Un grand pourcentage indique ce qui a été fait aujourd'hui.",
        href: "/haccp",
      },
      {
        text: "Nouveau : un code HACCP unique pour l'établissement. Une tablette en cuisine ou un téléphone s'ouvre avec ce code, sans compte salarié et sans choisir de nom, et n'affiche que l'HACCP.",
        href: "/haccp/appareils",
      },
      {
        text: "Ajoute une ou plusieurs tablettes ou téléphones depuis HACCP, « Tablettes et téléphones » : un QR code à scanner, et c'est prêt. L'appareil se verrouille seul après 5 minutes sans toucher l'écran.",
        href: "/haccp/appareils",
      },
    ],
  },
  {
    version: "0.192.0",
    date: "2026-12-05",
    title: "Plus de messagerie entre membres",
    highlights: [
      {
        text: "La messagerie d'équipe est retirée : plus de page Messages, plus d'onglet Messages sur le téléphone, plus de bouton « Écrire » dans L'équipe et plus d'e-mail de messages non lus. Les anciennes conversations sont effacées.",
      },
      {
        text: "L'entraide (questions et réponses entre collègues) et les ambassadeurs sont retirés de la boîte à idées. Les idées, les votes et les commentaires sur une idée restent, et les points des contributeurs ne comptent plus que les idées.",
        href: "/idees/contributeurs",
      },
    ],
  },
  {
    version: "0.191.0",
    date: "2026-12-05",
    title: "Connexion plus simple : sans code et avec un mot de passe court",
    highlights: [
      {
        text: "La connexion ne demande plus que l'adresse e-mail et le mot de passe : plus aucun code à 6 chiffres, pour personne, y compris la direction.",
      },
      { text: "Un mot de passe de 6 caractères suffit désormais, sans obligation de mélanger lettres et chiffres." },
      {
        text: "Vous restez prévenu par notification et par e-mail à chaque connexion depuis un appareil jamais utilisé. Mon profil liste vos appareils et vos sessions ouvertes, et permet de fermer les autres sessions.",
        href: "/profil#appareils",
      },
    ],
  },
  {
    version: "0.190.0",
    date: "2026-12-04",
    title: "Suivre les acomptes et préparer la fermeture",
    highlights: [
      {
        text: "Dans Commercial, la vue Encaissements à vérifier remonte les devis acceptés, en commençant par les événements arrivés à échéance dont l’acompte n’est pas enregistré.",
        href: "/commercial",
      },
      {
        text: "Dans le rapport de fermeture, un aperçu mobile du Flash réunit les chiffres du jour accessibles à ton compte, avec leur source.",
        href: "/rapports/fermeture",
      },
      {
        text: "L’import de caisse conserve les articles identiques dans un ticket quand le fichier ne donne pas de référence de ligne. Deux imports simultanés du même ticket détaillé ne peuvent plus le compter deux fois.",
        href: "/ventes",
      },
    ],
  },
  {
    version: "0.189.0",
    date: "2026-12-04",
    title: "Un nouvel emblème pour Altaïr",
    highlights: [
      {
        text: "L'aigle bordeaux et son étoile deviennent le logo d'Altaïr. Tu les retrouves dans le site, dans l'onglet du navigateur et sur l'icône de l'application installée.",
      },
    ],
  },
  {
    version: "0.188.0",
    date: "2026-12-04",
    title: "Une nouvelle palette et une lecture Gmail plus fiable",
    highlights: [
      { text: "L'interface adopte des fonds ivoire, des sélections rouge pâle et des boutons bordeaux." },
      {
        text: "Si Gmail renvoie une réponse illisible, Altaïr affiche une erreur dans Boîtes mail et programme une nouvelle tentative.",
        href: "/boite-mail/boites",
      },
    ],
  },
  {
    version: "0.187.0",
    date: "2026-12-02",
    title: "Un bénéfice estimé plus juste",
    highlights: [
      {
        text: "Le coût de la paie dans le bénéfice estimé compte maintenant les majorations d'heures supplémentaires et complémentaires, les primes, la provision de congés payés et les repas, et plus seulement les heures au taux de base.",
      },
      {
        text: "Le matériel et les travaux inscrits au registre des immobilisations sont répartis sur leur durée d'usage au lieu d'être comptés en entier le jour de l'achat. Liez chaque bien à sa facture dans Conformité, Registres, Immobilisations : sans ce lien, le résultat vous prévient que l'achat peut être compté deux fois.",
        href: "/conformite/registres",
      },
      {
        text: "Les chiffres des mois déjà clôturés peuvent différer du recalcul actuel : la page Clôtures explique pourquoi.",
        href: "/finance/clotures",
      },
      {
        text: "L'export de paie gagne des colonnes en fin de fichier, sans décaler les colonnes existantes. Ces chiffres restent des estimations : Pennylane reste la comptabilité officielle.",
      },
    ],
  },
  {
    version: "0.186.0",
    date: "2026-12-02",
    title: "Chacun voit ce qui concerne son métier",
    highlights: [
      {
        text: "Le menu et les onglets du téléphone ne proposent plus que les pages ouvertes à votre compte : plus aucun lien ne mène à « Accès refusé ». Si un accès manque, la page dit lequel et qui peut l'accorder.",
      },
      {
        text: "L'accueil s'ouvre sur la vue de votre fonction (direction, finance, salle, cuisine…) et compare des jours terminés : en tout début de mois, le mois précédent entier, avec un lien vers le mois en cours.",
      },
      {
        text: "Huit profils métier (maître d'hôtel, serveur, barman, commis, réceptionnaire, maintenance, marketing, gestionnaire de paie) se posent en un clic sur la fiche d'accès d'une personne. Le profil paie est en lecture seule.",
      },
      {
        text: "La finance tient en 9 entrées de menu au lieu de 16, le HACCP sépare le terrain des registres, et les « check-lists » s'appellent désormais « listes de contrôle ».",
      },
    ],
  },
  {
    version: "0.185.0",
    date: "2026-12-02",
    title: "ALTAIR plus stable quand il y a beaucoup de données",
    highlights: [
      {
        text: "Le chiffre d'affaires, les couverts et le ticket moyen sont calculés directement par la base : les écrans restent rapides même avec une longue période de ventes.",
      },
      {
        text: "Au-delà de 80 000 lignes de vente sur la période choisie, les écrans de détail demandent de réduire la période au lieu de ralentir tout le site.",
      },
      {
        text: "Un envoi automatique qui échoue n'empêche plus les suivants, et deux appuis simultanés sur la pointeuse n'enregistrent plus deux arrivées.",
      },
    ],
  },
  {
    version: "0.184.0",
    date: "2026-12-02",
    title: "Clôture mensuelle : un mois terminé ne change plus en silence",
    highlights: [
      {
        text: "Dans Finance › Clôtures, vous clôturez un mois terminé, établissement par établissement. Ses chiffres sont gardés tels quels, et toute saisie datée dans ce mois est refusée tant que vous ne le rouvrez pas avec un motif.",
      },
      {
        text: "Un avenant qui prend effet dans le passé demande un motif, et son effet sur la masse salariale déjà écoulée est chiffré et inscrit au journal.",
      },
      {
        text: "Le SMIC est daté (12,51 € de l'heure depuis le 1er décembre 2026) et la marge de chaque plat est calculée aux prix d'achat du mois de la vente.",
      },
    ],
  },
  {
    version: "0.183.0",
    date: "2026-12-02",
    title: "Factures Pennylane : vous tranchez les cas douteux",
    highlights: [
      {
        text: "Une facture Pennylane qui ressemble à un achat déjà saisi dans ALTAIR est listée « à confirmer » : vous indiquez si c'est la même pièce ou une pièce distincte, et votre choix est gardé. Tant que vous n'avez pas tranché, elle n'est pas comptée et c'est signalé sur chaque mois concerné.",
        href: "/finance/categories-pennylane",
      },
      {
        text: "Un relevé mensuel d'un fournisseur est rapproché de ses livraisons saisies une à une : ALTAIR affiche les livraisons, leur total et l'écart, puis vous confirmez.",
      },
      {
        text: "Les avoirs lus dans Pennylane sont déduits du coût. Quand l'impôt d'un plat ne peut pas être estimé, il s'affiche « Donnée manquante » et non 0 %.",
      },
    ],
  },
  {
    version: "0.182.0",
    date: "2026-12-02",
    title: "Journal des actions consultable et mieux cloisonné",
    highlights: [
      {
        text: "Nouvelle page Journal dans Administration : qui a fait quoi et quand, avec un export. Les données personnelles y sont masquées.",
        href: "/administration/journal",
      },
      { text: "Les exports et les PDF téléchargés sont désormais tracés dans le journal." },
      {
        text: "Le cloisonnement entre restaurants s'applique à chaque action, export et téléchargement, plus seulement à l'affichage des pages.",
      },
    ],
  },
  {
    version: "0.181.0",
    date: "2026-12-02",
    title: "Base de données et registres mieux protégés",
    highlights: [
      {
        text: "Le journal des actions est désormais chaîné : chaque ligne porte une empreinte liée à la précédente. Dans Administration, « Vérifier l'intégrité du journal » signale toute ligne modifiée ou non chaînée.",
        href: "/administration",
      },
      {
        text: "Le journal et les registres (téléchargements, consultations de données sensibles) ne peuvent plus être vidés ni modifiés en base.",
      },
      {
        text: "ALTAIR se connecte à sa base avec un compte aux droits réduits, sans droits d'administration. Rien ne change dans votre utilisation.",
      },
    ],
  },
  {
    version: "0.180.0",
    date: "2026-12-02",
    title: "Des chiffres financiers plus fiables",
    highlights: [
      {
        text: "Une facture saisie dans ALTAIR n'efface plus les autres factures Pennylane du même poste : seule la même facture est écartée, et une facture qui lui ressemble sans correspondre exactement est mise « à confirmer » au lieu d'être comptée.",
        href: "/finance/benefice",
      },
      {
        text: "Un loyer trimestriel ou une assurance annuelle lus dans Pennylane peuvent être étalés sur 3, 6 ou 12 mois, catégorie par catégorie.",
        href: "/finance/categories-pennylane",
      },
      {
        text: "L'impôt estimé se calcule sur l'exercice en cours et ne change plus selon qu'on regarde un jour ou un mois. Si ALTAIR n'a pas les ventes de tout l'exercice, c'est signalé ; sans vente, il affiche « Donnée manquante ».",
      },
      {
        text: "Un shift validé ne peut plus être modifié ni supprimé : corriger des heures validées demande un motif écrit, gardé au journal.",
        href: "/planning",
      },
    ],
  },
  {
    version: "0.179.0",
    date: "2026-12-02",
    title: "Allergènes et HACCP plus sûrs",
    highlights: [
      {
        text: "Un plat n'est plus jamais affiché comme convenant à une allergie tant que les allergènes de tous ses ingrédients n'ont pas été vérifiés : il indique « Demandez au personnel ». Sur chaque produit, cochez « J'ai vérifié les allergènes » après avoir lu l'étiquette.",
        href: "/menus/allergenes",
      },
      {
        text: "Une température hors plage ouvre une action corrective à clôturer et prévient les responsables. Un relevé saisi sans réseau est gardé sur l'appareil puis envoyé.",
        href: "/haccp",
      },
      {
        text: "Les actions correctives, les passages du prestataire nuisibles et les pointages ne peuvent plus être modifiés ni supprimés après coup : seules la clôture, la validation ou une annulation avec motif restent possibles.",
        href: "/haccp",
      },
    ],
  },
  {
    version: "0.178.0",
    date: "2026-12-02",
    title: "Connexion et accès renforcés",
    highlights: [
      {
        text: "La double authentification devient obligatoire pour toute la direction (propriétaire, administrateur, directeur, gérant, comptable, RH, contrôleur) : à la prochaine connexion, ALTAIR vous demande de l'activer dans votre profil avec une application d'authentification. Ce réglage ne peut plus être retiré ; seule la démonstration en est dispensée.",
        href: "/profil",
      },
      {
        text: "Un salarié sorti perd son accès à la fin de son contrat, et les données sensibles des contrats ne sont visibles que par les personnes autorisées.",
        href: "/equipe",
      },
    ],
  },
  {
    version: "0.177.0",
    date: "2026-12-01",
    title: "Nouvelles couleurs : ivoire et bordeaux",
    highlights: [
      {
        text: "ALTAIR change de couleurs : un fond ivoire doux, des touches bordeaux, un menu de gauche clair et un nouvel emblème, y compris sur l'icône de l'application installée. Rien ne change dans vos données ni dans le fonctionnement.",
        href: "/",
      },
    ],
  },
  {
    version: "0.176.0",
    date: "2026-12-01",
    title: "Pointeuse sur tablette et émargement",
    highlights: [
      {
        text: "La tablette de pointage affiche les shifts du jour : qui est en retard, qui est en service, qui a terminé. Chacun touche sa carte, voit son horaire, son repas et sa pause, puis « Commencer mon shift » ou « Terminer mon shift ».",
        href: "/pointeuse/borne",
      },
      {
        text: "Plus de code à taper : à chaque pointage, une photo est prise automatiquement après un compte à rebours 3, 2, 1, puis le salarié signe au doigt. Photo et signature sont obligatoires.",
        href: "/pointeuse/borne",
      },
      {
        text: "Nouvelle page Émargement : pour chaque shift, l'horaire prévu, l'heure pointée (en rouge si elle s'écarte), les photos d'arrivée et de départ, les heures réelles à vérifier. Cochez et validez : la paie prend ces heures.",
        href: "/pointeuse/emargement",
      },
    ],
  },
  {
    version: "0.175.0",
    date: "2026-12-01",
    title: "Mode clair partout",
    highlights: [
      {
        text: "ALTAIR s'affiche désormais toujours en clair, sur tous les écrans et tous les appareils. Le mode sombre et son bouton lune / soleil sont retirés.",
        href: "/",
      },
    ],
  },
  {
    version: "0.174.0",
    date: "2026-12-01",
    title: "Nouveau design sur les derniers écrans",
    highlights: [
      {
        text: "Les écrans arrivés aujourd'hui (réponses aux e-mails, étiquettes cuisine, repas du personnel, commandes du jour, hygiène, annulation d'une réservation par le client) prennent à leur tour le nouveau design. Rien ne change dans leur fonctionnement.",
        href: "/",
      },
    ],
  },
  {
    version: "0.173.0",
    date: "2026-12-01",
    title: "Nouveau visage d'ALTAIR",
    highlights: [
      {
        text: "Nouveau visage d'ALTAIR : couleurs, typographies et cartes entièrement redessinées, menu de gauche plus étroit et repliable en simple colonne d'icônes, accueil repensé. Rien ne change dans vos données ni dans le fonctionnement.",
        href: "/",
      },
      {
        text: "Une page de présentation accueille les visiteurs qui ne sont pas connectés ; la connexion et l'inscription ont été redessinées.",
        href: "/",
      },
    ],
  },
  {
    version: "0.172.0",
    date: "2026-12-01",
    title: "Hygiène : rappels de produits, allergènes, nuisibles, dossier scellé",
    highlights: [
      {
        text: "Rappels de produits : ALTAIR lit chaque jour les rappels officiels (RappelConso) et les compare à vos étiquettes, vos lots en stock et vos produits. Si l'un vous concerne, une action corrective s'ouvre et vous êtes prévenu.",
        href: "/haccp/rappels",
      },
      {
        text: "Matrice des allergènes de toute la carte, prête à imprimer, et une page pour vos clients avec QR code : ils cochent ce qu'ils ne mangent pas et voient les plats qui leur conviennent.",
        href: "/menus/allergenes",
      },
      {
        text: "Nuisibles : le contrat du prestataire (n° Certibiocide, plan des pièges), et chaque passage signé par le technicien sur son téléphone grâce à un lien. Un passage en retard ou des nuisibles constatés ouvrent une action corrective.",
        href: "/haccp/nuisibles",
      },
      {
        text: "Le dossier HACCP en PDF est maintenant scellé : un QR code permet à l'inspecteur de vérifier en quelques secondes que le document n'a pas été modifié.",
        href: "/haccp/dossier",
      },
      {
        text: "Relevés de température sans réseau : la tournée est gardée sur le téléphone avec l'heure du relevé, puis envoyée toute seule quand le réseau revient.",
        href: "/haccp/releves",
      },
    ],
  },
  {
    version: "0.171.0",
    date: "2026-12-01",
    title: "Coût des formules, commandes du jour, annulation par le client",
    highlights: [
      {
        text: "Formules entrée, plat, dessert avec plats au choix et suppléments : ALTAIR calcule le coût matière du choix le moins cher au plus cher, le coût moyen selon ce que vos clients choisissent vraiment, et votre marge dans chaque cas (y compris avec le supplément).",
        href: "/commercial/menus",
      },
      {
        text: "Commandes du jour : chaque matin, ALTAIR vous dit quels fournisseurs commander aujourd'hui (heure limite, jours de livraison) et combien, d'après vos ventes prévues et vos fiches techniques, arrondi au colis. Un clic prépare le bon de commande, que vous relisez avant de l'envoyer.",
        href: "/achats/commandes/du-jour",
      },
      {
        text: "Vos clients peuvent annuler eux-mêmes leur réservation depuis le lien de leur e-mail, jusqu'au délai que vous choisissez : la table se libère, vous êtes prévenu et la place est proposée à la liste d'attente.",
        href: "/reservations/horaires",
      },
    ],
  },
  {
    version: "0.170.0",
    date: "2026-12-01",
    title: "Étiquettes cuisine et repas du personnel",
    highlights: [
      {
        text: "Étiquettes cuisine : choisissez la préparation, le produit entamé ou le plat témoin, ALTAIR calcule la DLC, donne un numéro de lot, écrit la composition depuis la fiche technique avec les allergènes en gras, et ouvre le PDF au format exact du rouleau Brother 62 mm ou 102 mm (impression AirPrint depuis l'iPad).",
        href: "/haccp/etiquettes",
      },
      {
        text: "Chaque étiquette de préparation ou de produit entamé va toute seule dans la traçabilité : le rappel des DLC et la recherche d'un lot la retrouvent, et le QR code de l'étiquette ouvre cette recherche.",
        href: "/haccp/tracabilite/lot",
      },
      {
        text: "Durées de conservation réglées une fois par fiche et par produit (J+n), reprises à chaque impression ; la DLC d'un produit entamé ne dépasse jamais celle du fabricant.",
        href: "/haccp/etiquettes/conservation",
      },
      {
        text: "Repas du personnel : choisissez le plat et les salariés (ceux au planning en un clic), offert, au coût de revient ou à prix libre. Récapitulatif du mois par personne avec coût matière, montant payé et avantage en nature estimé, et les écarts avec les repas cochés sur les shifts.",
        href: "/menus/repas-personnel",
      },
    ],
  },
  {
    version: "0.169.0",
    date: "2026-12-01",
    title: "Réponses aux e-mails préparées pour vous",
    highlights: [
      {
        text: "Boîte mail › Réponses à relire : pour une demande de réservation, une facture, un devis ou une commande reçus par e-mail, ALTAIR prépare une réponse personnalisée (prénom, objet, établissement) d'après vos modèles. Vous la relisez, la corrigez si besoin, puis cliquez « Envoyer ». Rien ne part sans votre clic.",
        href: "/boite-mail/reponses",
      },
      {
        text: "Modèles prêts à l'emploi (réservation, facture, devis, commande), modifiables, avec un mot-clé facultatif. Les adresses automatiques (no-reply, newsletters) ne reçoivent jamais de réponse, et une conversation n'en reçoit qu'une.",
        href: "/boite-mail/reponses#modeles",
      },
    ],
  },
  {
    version: "0.168.0",
    date: "2026-12-01",
    title: "Menu de gauche plus étroit",
    highlights: [
      {
        text: "Sur ordinateur, le menu de gauche prend moins de place : le contenu est plus large, et la page tient à l'écran sur un portable sans avoir à la faire défiler vers la droite.",
        href: "/",
      },
    ],
  },
  {
    version: "0.167.0",
    date: "2026-12-01",
    title: "Challenges serveurs, rapports sur mesure, automatisations avancées, abonnements",
    highlights: [
      {
        text: "Challenges des serveurs : doubles, desserts, apéritifs, digestifs, vins, meilleur CA ou CA par heure, calculés tout seuls depuis les ventes de la caisse. Objectif collectif, récompenses, classement en direct, records, et résultat envoyé à chacun à la fin.",
        href: "/ventes/challenges",
      },
      {
        text: "Rapports sur mesure : choisissez les indicateurs et leur ordre, voyez l'aperçu, et choisissez le public (les serveurs et la cuisine ne voient jamais le résultat ni la trésorerie). Un envoi peut ne partir que si un seuil est dépassé, par exemple « food cost au-dessus de 32 % ».",
        href: "/rapports#personnaliser",
      },
      {
        text: "Automatisations avancées : une règle peut ne s'appliquer que certains jours ou à certaines heures, seulement si la situation contient un mot, après un délai (si elle dure), ou après la validation d'une personne choisie.",
        href: "/automatisations",
      },
      {
        text: "Nouvelle page Abonnements : tout ce que vous payez chaque mois, trimestre ou année, repéré tout seul dans les factures et les charges, avec le coût mensuel et annuel, la prochaine échéance, les hausses de prix et les abonnements à vérifier.",
        href: "/finance/abonnements",
      },
    ],
  },
  {
    version: "0.166.0",
    date: "2026-12-01",
    title: "Prévisions avec le calendrier, planning proposé, simulations",
    highlights: [
      {
        text: "Les prévisions tiennent compte des jours fériés, des vacances scolaires de votre zone (déduite du code postal) et de vos événements (salon, concert, travaux…). L'effet des vacances et des fériés est mesuré sur vos propres ventes de l'année passée.",
        href: "/finance/previsions",
      },
      {
        text: "Planning proposé : ALTAIR prépare les shifts de la semaine d'après le chiffre d'affaires prévu, vos horaires habituels et les contrats, dans les limites légales. Vous cochez ce que vous gardez, c'est ajouté en brouillon, puis vous publiez.",
        href: "/planning/proposition",
      },
      {
        text: "Nouvelle page Simulations : « Puis-je embaucher ? », « Combien puis-je investir dans un deuxième restaurant ? », « Comment gagner 5 000 € de plus par mois ? », chiffré sur vos 3 derniers mois.",
        href: "/finance/simulations",
      },
    ],
  },
  {
    version: "0.165.0",
    date: "2026-12-01",
    title: "Sécurité renforcée : chaque restaurant isolé, alerte de connexion, sauvegardes testées",
    highlights: [
      {
        text: "Vos données sont maintenant isolées aussi dans la base elle-même : même en cas d'erreur dans un écran, un autre restaurant ne peut ni voir ni modifier vos chiffres.",
      },
      {
        text: "Une connexion à votre compte depuis un téléphone ou un ordinateur jamais utilisé vous envoie une alerte (notification et e-mail) avec l'appareil, l'heure et l'adresse. La liste de vos appareils est dans votre profil, où vous pouvez en oublier un.",
        href: "/profil#appareils",
      },
      {
        text: "Administration : nouvelle liste « Consultations sensibles » qui montre qui a ouvert les pages de finances, de banque ou de salaires, et quand.",
        href: "/administration",
      },
      {
        text: "Réservations TheFork, OpenTable et Google : chaque lecture est notée dans l'historique du connecteur, et après une erreur ALTAIR réessaie tout seul en espaçant les essais.",
        href: "/connect",
      },
      {
        text: "Sauvegardes : la dernière sauvegarde est restaurée chaque semaine pour vérifier qu'elle fonctionne. La copie chiffrée hors du serveur est prête et attend le choix du stockage.",
      },
    ],
  },
  {
    version: "0.164.0",
    date: "2026-12-01",
    title: "Rentabilité et marketing : achats malins, commissions, photos et idées de posts",
    highlights: [
      {
        text: "Demandes de prix : ALTAIR coche les produits à commander et les fournisseurs qui les vendent ; chacun répond en ligne avec son lien, le comparatif (livraison comprise) désigne le moins cher et crée les bons de commande en un clic.",
        href: "/achats/demandes-de-prix",
      },
      {
        text: "Commandes groupées : une seule commande chez un fournisseur pour plusieurs établissements, un bon prérempli par établissement, frais de livraison répartis au prorata, un seul e-mail au fournisseur.",
        href: "/achats/commandes-groupees",
      },
      {
        text: "Note de chaque fournisseur sur 5, calculée seule : ponctualité, livraisons complètes, stabilité des prix, demandes d'avoir.",
        href: "/fournisseurs",
      },
      {
        text: "Commissions Uber Eats, Deliveroo… et redevances de franchise ajoutées seules aux charges à partir de vos ventes ; la facture réelle remplace l'estimation.",
        href: "/finance/commissions",
      },
      {
        text: "Fiches techniques : perte de préparation par ligne (épluchage, parage) et photo du plat, réutilisée par le Studio. Nouvelle médiathèque.",
        href: "/studio/mediatheque",
      },
      {
        text: "Réseaux sociaux : meilleur horaire de publication par jour, idées de posts tirées de vos ventes, avis et photos, alerte quand un même plat revient trop vite.",
        href: "/reseaux-sociaux/idees",
      },
      { text: "Accueil : nouvelle tuile Activité (présents, livraisons attendues, tâches du jour).", href: "/" },
    ],
  },
  {
    version: "0.163.0",
    date: "2026-12-01",
    title: "Tablettes verrouillées, accueil HACCP en tuiles, accès multiples",
    highlights: [
      {
        text: "Une tablette appairée reste verrouillée sur son usage : la borne ne fait que le pointage, la tablette HACCP que l'HACCP. Aucun compte ne peut plus s'y ouvrir ; pour la libérer, retirez-la depuis le menu Tablettes.",
        href: "/tablettes",
      },
      {
        text: "Tablette HACCP : nouvel accueil en grandes tuiles (Traçabilité, Températures, Plan de nettoyage, Checklist, Huiles), compteurs de tâches Aujourd'hui / Semaine / Mois et onglets en bas : Accueil, Historique, Tâches, Paramètres.",
      },
      {
        text: "Code à 4 chiffres : vous le fixez vous-même, ou vous laissez chaque salarié le choisir depuis son profil. Le même code sert à pointer et à ouvrir la tablette HACCP.",
        href: "/pointeuse/codes",
      },
      {
        text: "Accès salarié : cochez un, deux ou les trois accès à la fois (Espace salarié, HACCP, RH et planning), sur la fiche du salarié.",
        href: "/equipe",
      },
      {
        text: "Équipe : ouvrez l'accès de plusieurs salariés d'un coup en les cochant dans la liste.",
        href: "/equipe",
      },
    ],
  },
  {
    version: "0.162.0",
    date: "2026-12-01",
    title: "Registres sans papier, calendrier fiscal, qualité des plats, liste d'attente",
    highlights: [
      {
        text: "Registres : EPI remis à chaque salarié, exercices incendie, contrôles réglementaires, attestations de vigilance. Les contrôles se remplissent tout seuls avec les rapports rangés dans Documents, et ALTAIR repère dans vos achats les fournisseurs qui dépassent 5 000 € HT sur 12 mois. Prochaine échéance proposée, alerte quand c'est échu.",
        href: "/conformite/registres",
      },
      {
        text: "Immobilisations et crédit-bail : les factures d'équipement de 500 € HT et plus (Achats ou Pennylane) vous sont proposées, un clic suffit pour les inscrire. Valeur nette et amortissement estimés, loyers restants des contrats ; le tableau officiel reste celui de votre expert-comptable.",
        href: "/conformite/registres?r=immobilisations",
      },
      {
        text: "Calendrier fiscal et social : TVA, DSN et URSSAF, impôt sur les sociétés, CFE et comptes annuels pour 12 mois, calculés depuis vos réglages et l'effectif de l'équipe ; à ajouter à votre agenda en un clic. Obligations selon l'effectif (CSE, règlement intérieur…) et durées de conservation des documents. Règles à faire valider par l'expert-comptable.",
        href: "/conformite/calendrier",
      },
      {
        text: "Qualité des plats : au passe, pesez l'assiette et jugez le dressage avec une photo ; ALTAIR compare au poids de la fiche technique et suit la régularité de chaque plat.",
        href: "/haccp/qualite",
      },
      {
        text: "Liste d'attente des réservations : dès qu'une réservation est annulée, la place est proposée par e-mail à la première personne qui convient ; un clic transforme l'inscription en réservation.",
        href: "/reservations/attente",
      },
    ],
  },
  {
    version: "0.161.0",
    date: "2026-12-01",
    title: "Recrutement, intégration, formations, entretiens, compétences ; flux entre sociétés ; accueil par fonction",
    highlights: [
      {
        text: "Recrutement : ouvrez un poste, ajoutez chaque CV reçu et suivez-le par étape (présélection, entretien, essai, proposition). « Embaucher » crée la fiche salarié et démarre son intégration en un clic. Les candidatures non retenues de plus de 2 ans sont signalées pour être effacées (règle CNIL).",
        href: "/equipe/recrutement",
      },
      {
        text: "Intégration des nouveaux : un parcours daté pour chaque arrivée (DPAE, contrat, tenue, consignes, visite médicale…). Les étapes se cochent toutes seules dès que la donnée existe dans ALTAIR : DPAE enregistrée, contrat signé, code de pointage, espace salarié, formation hygiène.",
        href: "/equipe/integration",
      },
      {
        text: "Formations : qui a suivi quoi, avec l'attestation rangée dans le dossier du salarié, et la date de renouvellement proposée (SST tous les 2 ans, permis d'exploitation tous les 10 ans). Les formations expirées ou à renouveler sont signalées.",
        href: "/equipe/formations",
      },
      {
        text: "Entretiens : la date de l'entretien de parcours professionnel est calculée pour chaque salarié (le premier dans l'année de l'embauche, puis tous les 4 ans, selon la loi du 24 octobre 2025). Planifiez, écrivez le compte rendu, remettez-le au salarié en PDF dans son espace.",
        href: "/equipe/entretiens",
      },
      {
        text: "Compétences : une grille salariés × postes (accueil, service, bar, chaud, pâtisserie…). Un poste tenu par moins de deux personnes autonomes est signalé.",
        href: "/equipe/competences",
      },
      {
        text: "Groupe : les flux entre vos sociétés (loyers, prestations de la holding, comptes courants, prêts, dividendes) sont repérés tout seuls dans les factures et les relevés bancaires ; vous les acceptez d'un clic. ALTAIR montre ce qui s'annule entre sociétés et les encours, à valider par l'expert-comptable.",
        href: "/groupe/flux",
      },
      {
        text: "Centre de commande par fonction : Direction, Finance, Exploitation, Cuisine, RH ou Marketing, puis affichez, masquez et ordonnez les blocs comme vous voulez. Nouvelle tuile Équipe.",
        href: "/tableau-de-bord",
      },
    ],
  },
  {
    version: "0.160.0",
    date: "2026-12-01",
    title: "Boîte mail : vos e-mails et factures reçues dans ALTAIR",
    highlights: [
      {
        text: "Reliez une ou plusieurs boîtes Gmail en un clic (« Se connecter avec Google ») : ALTAIR lit les e-mails reçus toutes les 30 minutes, sans jamais rien modifier, supprimer ni envoyer dans Gmail.",
        href: "/boite-mail/boites",
      },
      {
        text: "Boîte de réception commune à toutes vos boîtes, triée toute seule : factures, devis, attestations, réservations et groupes, commandes.",
        href: "/boite-mail",
      },
      {
        text: "Factures, devis et attestations reçus en PDF : montants, numéro et date lus automatiquement (sans IA), facture retrouvée dans Pennylane, chez vos fournisseurs et dans les pannes qui attendent leur facture. Vous vérifiez, puis vous classez dans Documents ou rattachez à la panne en un clic.",
        href: "/boite-mail/factures",
      },
      {
        text: "La direction est prévenue de chaque facture ou attestation reçue (cloche, e-mail, téléphone) : nouveau sujet « Boîte mail » dans vos préférences de notification.",
        href: "/notifications/preferences",
      },
      {
        text: "En attendant la validation de Google, la lecture Gmail ne marche que pour les adresses ajoutées comme testeurs, et la boîte est à relier à nouveau tous les 7 jours.",
      },
    ],
  },
  {
    version: "0.159.0",
    date: "2026-12-01",
    title: "HACCP : suivi par jour, étiquettes en rafale, historique",
    highlights: [
      {
        text: "Suivi par jour : pour chaque jour de la semaine, ce qui est fait sur ce qui était prévu (relevés, nettoyage, check-lists), calculé tout seul. Les jours fermés sont marqués.",
        href: "/haccp/suivi",
      },
      {
        text: "Traçabilité en rafale : photographiez les étiquettes à la suite, chacune est enregistrée aussitôt. Le produit peut être précisé plus tard avec « Compléter ».",
        href: "/haccp/tracabilite?mode=rafale",
      },
      {
        text: "Historique : chaque module HACCP avec une recherche et un export Excel sur la période choisie.",
        href: "/haccp/historique",
      },
      {
        text: "Relevés de température : filtre par zone (Cuisine, Sous-sol…), d'après l'emplacement de chaque équipement.",
        href: "/haccp/releves",
      },
    ],
  },
  {
    version: "0.158.0",
    date: "2026-12-01",
    title: "Pannes suivies de bout en bout, coûts de maintenance",
    highlights: [
      {
        text: "Une panne signalée prévient aussitôt la direction et les responsables maintenance (cloche, e-mail, téléphone selon vos réglages). La fiche de la panne montre où elle en est : signalée, devis reçu, devis validé, réparée, facture rattachée.",
        href: "/maintenance",
      },
      {
        text: "Ajoutez le devis du réparateur en déposant son PDF : ALTAIR lit tout seul le montant HT et TTC, le numéro et la date (sans IA payante). Vous le validez ou le refusez d'un clic ; les devis à valider apparaissent dans Maintenance et dans les Alertes.",
      },
      {
        text: "Une fois le devis validé, la facture du réparateur se rattache toute seule à la panne dès qu'elle arrive dans Pennylane (même réparateur, montant proche du devis). Sinon, déposez le PDF de la facture : il est lu automatiquement.",
      },
      {
        text: "Nouvelle page Coûts : ce que vos réparations et entretiens coûtent par mois et par année (comparé à l'an dernier), par équipement et par réparateur, la part de votre chiffre d'affaires, et ce qui manque encore dans les charges de votre résultat.",
        href: "/maintenance/couts",
      },
    ],
  },
  {
    version: "0.157.0",
    date: "2026-12-01",
    title: "Bouton « Démonstration » : ALTAIR tout relié",
    highlights: [
      {
        text: "Super-administrateur : un bouton « Démonstration » en haut de l'écran ouvre ALTAIR comme si tous vos comptes étaient reliés (caisse, Pennylane, banque, Google, Instagram et Facebook, plateformes de réservation), avec des chiffres sur chaque écran : ventes au ticket, achats, marges, fiches techniques, équipe et plannings, masse salariale, banque, avis, publications.",
      },
      {
        text: "Les données sont fictives, rangées dans une organisation de démonstration à part : elles ne se mélangent jamais avec vos vraies données, et rien n'est envoyé à l'extérieur (ni e-mail, ni SMS, ni publication). L'historique couvre les deux années précédentes et le mois en cours, pour voir les comparaisons N-1.",
      },
      {
        text: "Un clic sur « Quitter la démonstration » vous ramène à votre société. La démonstration se prépare en une vingtaine de secondes au premier clic de la journée, puis s'ouvre tout de suite.",
      },
    ],
  },
  {
    version: "0.156.0",
    date: "2026-12-01",
    title: "Supprimer aussi sa dernière société et son dernier établissement",
    highlights: [
      {
        text: "Dans Administration, le lien « Supprimer » apparaît désormais aussi pour la dernière société et le dernier établissement du compte. L'écran de confirmation prévient que le compte n'aura plus d'établissement, liste tout ce qui sera effacé, et demande de retaper le nom exact.",
        href: "/administration",
      },
      {
        text: "Après la suppression, votre compte et vos accès restent : ALTAIR vous ramène à l'administration pour créer une nouvelle société et un nouvel établissement.",
      },
    ],
  },
  {
    version: "0.155.0",
    date: "2026-12-01",
    title: "Documents : la liste des pièces est prête",
    highlights: [
      {
        text: "En ouvrant Documents, vous trouvez la liste des pièces d'un restaurant-brasserie, rangée par rubrique : Kbis, licence, assurances, extincteurs, électricité, gaz, hotte, plan de maîtrise sanitaire, Sacem…",
        href: "/documents",
      },
      {
        text: "Glissez le fichier sur sa ligne (ou touchez pour le choisir) : il est rangé tout seul, et l'échéance est lue dans le PDF quand elle y est écrite. ALTAIR vous prévient avant qu'elle expire.",
      },
      {
        text: "Chaque pièce déposée sert aussitôt de justificatif dans Conformité et dans le dossier S.O.S. contrôle, et la page Conformité affiche combien de pièces sont fournies.",
        href: "/conformite",
      },
    ],
  },
  {
    version: "0.154.0",
    date: "2026-12-01",
    title: "Borne de pointage et tablette HACCP, sans compte ouvert",
    highlights: [
      {
        text: "Nouveau menu Tablettes : ajoutez la borne de pointage (entrée du personnel) et la tablette HACCP (cuisine). Un code de 8 caractères ou un QR code suffit pour appairer la tablette : aucun compte de gérant ne reste ouvert dessus, et « Retirer » coupe son accès à tout moment.",
        href: "/tablettes",
      },
      {
        text: "Borne : plein écran, chacun touche son nom et tape son code PIN ; photo au pointage en option (visible du responsable, effacée après 31 jours). Le QR code pour pointer avec son téléphone reste proposé.",
      },
      {
        text: "Tablette HACCP : elle n'ouvre que l'HACCP. Le salarié touche son nom, tape son code PIN (le même que pour pointer) et chaque relevé porte son nom ; la tablette se referme seule après 3 minutes sans toucher l'écran.",
      },
      {
        text: "Guide pas à pas pour installer ALTAIR sur le téléphone de chaque salarié (planning, documents, messages de l'équipe) et sur les tablettes, avec un bouton « Installer l'application » sur Android.",
        href: "/aide/applications",
      },
    ],
  },
  {
    version: "0.153.0",
    date: "2026-12-01",
    title: "Référencement : 36 sites où inscrire votre restaurant",
    highlights: [
      {
        text: "Référencement liste désormais 36 sites pour être vu partout : Google, Apple Plans, Bing, Waze, Tripadvisor, TheFork, Yelp, PagesJaunes, Uber Eats, Deliveroo, Instagram, TikTok, les guides (Michelin, Petit Futé, Le Fooding…) et les médias de sorties parisiens. La liste est rangée par catégorie et par pages (1, 2, 3, 4).",
        href: "/referencement#sites",
      },
      {
        text: "Pour chaque site : à quoi il sert, s'il est gratuit ou payant, les étapes pour s'inscrire, le lien officiel et vos informations prêtes à copier (nom, adresse, téléphone, horaires, description…), sans rien ressaisir.",
      },
      {
        text: "L'état se suit tout seul : « Inscrit (détecté) » quand ALTAIR le voit déjà (lien enregistré, avis reçus, bouton Réserver, compte relié), « Fiche à mettre à jour » dès qu'une information change, « À faire » sinon. Un site qui ne vous concerne pas peut être marqué « Non concerné ».",
      },
    ],
  },
  {
    version: "0.152.0",
    date: "2026-12-01",
    title: "Menu allégé : « Intelligence », « Tâches » et « Marketing » retirées",
    highlights: [
      {
        text: "Les catégories « Intelligence », « Tâches » et « Marketing » ne s'affichent plus dans le menu. Studio, Réseaux sociaux, Réputation et Référencement restent à leur place. Les calculs qui servent aux autres modules continuent de fonctionner, et rien n'a été supprimé.",
      },
      {
        text: "Vos équipes gardent leurs « Tâches du jour » dans leur espace, dans l'HACCP et dans « Mon service » ; les tâches en retard restent signalées dans les Alertes.",
        href: "/alertes",
      },
    ],
  },
  {
    version: "0.151.0",
    date: "2026-12-01",
    title: "Supprimer un relevé bancaire",
    highlights: [
      {
        text: "Banque › Importer un relevé : la liste « Relevés importés » permet de supprimer un relevé. Ses opérations disparaissent partout, tableau de bord compris.",
        href: "/banque/import",
      },
      {
        text: "Un compte bancaire peut aussi être supprimé avec toutes ses opérations, depuis « Comptes et règles ».",
        href: "/banque/comptes",
      },
    ],
    fixes: [
      "Les opérations d'un compte archivé ne comptent plus nulle part (opérations, catégories, rapports, exports).",
    ],
  },
  {
    version: "0.150.0",
    date: "2026-12-01",
    title: "Clôture de caisse par serveur",
    highlights: [
      {
        text: "Chaque soir, la caisse de chaque serveur (groupe, CB, espèces, total) et le « Total clôture caisse » de tout le monde, calculés tout seuls à partir des ventes de la caisse. Plus rien à noter quand Cashpad sera relié ; en attendant, saisie à la main possible.",
        href: "/service/caisse",
      },
      {
        text: "Les check-lists d'ouverture et de fermeture sont retirées : plus de rappels, plus rien à remplir dans « Mon service ». Celles déjà créées sont archivées, pas effacées.",
        href: "/service",
      },
      {
        text: "« Mon service » garde vos tâches du jour, le comptage de caisse, les sorties d'espèces, le cahier de liaison et les incidents.",
        href: "/service",
      },
    ],
  },
  {
    version: "0.149.0",
    date: "2026-12-01",
    title: "Planning : notes du jour, publication par équipe",
    highlights: [
      {
        text: "Une ligne « Notes et événements » en haut du planning : livraison, privatisation, événement… Les salariés la voient avec leur planning, et elle apparaît sur le PDF.",
        href: "/planning",
      },
      {
        text: "Publiez la cuisine sans attendre la salle (ou l'inverse) depuis le bandeau de chaque équipe. Seuls les salariés de l'équipe publiée sont prévenus.",
      },
      { text: "À chaque publication, le PDF de ce qui a été envoyé aux salariés est gardé : bouton « PDF publié »." },
      { text: "Les échanges de shift entre salariés sont retirés : seul le responsable modifie le planning." },
    ],
  },
  {
    version: "0.148.0",
    date: "2026-12-01",
    title: "Le coût de vos plats suit vos factures Pennylane",
    highlights: [
      {
        text: "Les lignes des factures fournisseurs lues dans Pennylane donnent maintenant le prix de chaque article, ramené au kilo, au litre ou à la pièce. Vous créez la fiche technique d'un plat, ALTAIR y met les prix tout seul et les met à jour à chaque nouvelle facture.",
        href: "/achats/prix/pennylane",
      },
      {
        text: "Une ligne incertaine est à confirmer une seule fois (ou à transformer en article en un clic) : ALTAIR la reconnaît ensuite sur toutes les factures du fournisseur.",
        href: "/achats/prix/pennylane",
      },
    ],
  },
  {
    version: "0.147.0",
    date: "2026-11-30",
    title: "Les bons de livraison apprennent les références",
    highlights: [
      {
        text: "Quand ALTAIR lit un bon de livraison, il retient le code-barres ou la référence fournisseur de chaque produit reconnu et les ajoute à sa fiche s'ils manquent. Le bon suivant est reconnu même si le fournisseur change le libellé, et le scan à l'inventaire retrouve le produit, sans rien saisir.",
      },
    ],
  },
  {
    version: "0.146.0",
    date: "2026-11-30",
    title: "Historique des prix des offres fournisseurs",
    highlights: [
      {
        text: "Chaque offre fournisseur garde maintenant l'historique de ses prix (saisie, mercuriale), avec la variation en % : ouvrez « Historique » sur la page de prix d'un article.",
        href: "/achats/prix",
      },
      {
        text: "Quand vous modifiez à la main l'offre de votre fournisseur habituel, son prix devient le prix catalogue : une hausse au-delà de votre seuil apparaît dans les alertes, comme pour une mercuriale importée.",
      },
    ],
  },
  {
    version: "0.145.0",
    date: "2026-11-30",
    title: "Bons de livraison lus gratuitement, sans clé d'IA",
    highlights: [
      {
        text: "La photo (ou le PDF) du bon de livraison est maintenant lue directement sur le serveur ALTAIR, gratuitement et sans aucun service payant : les manquants, quantités et prix différents sont signalés comme avant.",
        href: "/achats/commandes",
      },
      {
        text: "La clé d'IA devient une simple option : si vous en ajoutez une un jour, elle lira les bons difficiles (écriture à la main, photo très abîmée).",
      },
      { text: "Pour une bonne lecture : bon à plat, en entier, bien éclairé, photo nette." },
    ],
  },
  {
    version: "0.144.0",
    date: "2026-12-01",
    title: "Votre trésorerie se calcule toute seule depuis Pennylane",
    highlights: [
      {
        text: "Nouvel onglet « Prévision et échéances » dans Banque : solde de vos comptes, prévision à 30, 60 ou 90 jours et échéancier, lus dans Pennylane sans rien saisir.",
        href: "/banque/tresorerie",
      },
      {
        text: "Les transactions sont classées et rapprochées toutes seules des factures fournisseurs, des factures clients et des ventes de la caisse.",
        href: "/banque/tresorerie",
      },
      {
        text: "TVA estimée avec sa date de paiement, et alertes quand la trésorerie va passer sous votre seuil ou qu'une facture est en retard.",
        href: "/alertes",
      },
    ],
    fixes: ["Une facture client en brouillon ou annulée dans Pennylane n'est plus comptée comme à encaisser."],
  },
  {
    version: "0.143.0",
    date: "2026-12-01",
    title: "Météo et hôtels de Paris à côté de vos chiffres",
    highlights: [
      {
        text: "Bénéfice montre la météo de chaque jour (température maximale, pluie) à côté du jour comparé, et un encadré « Contexte à Paris » : température moyenne, jours de pluie et taux d'occupation des hôtels parisiens, pour la période et pour la période comparée.",
        href: "/finance/benefice",
      },
      {
        text: "Sources publiques et gratuites, lues automatiquement chaque matin : Météo-France (station Paris-Montsouris) et INSEE. Rien à relier. L'INSEE publie l'occupation des hôtels avec environ deux mois de retard.",
      },
    ],
  },
  {
    version: "0.142.0",
    date: "2026-12-01",
    title: "Vos chiffres expliqués, et le pré-bilan de l'année",
    highlights: [
      {
        text: "Bénéfice affiche un encadré « En clair » : combien vous gagnez, pourquoi c'est plus ou moins que la période comparée (ventes, achats, salaires, charges), si les marchandises et les salaires restent dans les repères de la restauration, la meilleure journée et le plat qui rapporte le plus ou fait perdre de l'argent.",
        href: "/finance/benefice",
      },
      {
        text: "Nouveau Pré-bilan : le compte de résultat de l'année présenté comme chez l'expert-comptable (ventes, achats consommés, charges externes, impôts et taxes, personnel, résultat, impôt estimé, résultat net), avec l'année précédente et mois par mois.",
        href: "/finance/pre-bilan",
      },
      {
        text: "Une liste « Avant la clôture » signale ce qui manque (mois sans vente, postes vides, inventaire de fin d'année, paramètres d'impôt) et rappelle ce que seul l'expert-comptable fait : amortissements, provisions, bilan et liasse fiscale.",
      },
    ],
  },
  {
    version: "0.141.0",
    date: "2026-12-01",
    title: "Ce que rapporte chaque plat vendu",
    highlights: [
      {
        text: "Dans Bénéfice, chaque plat vendu montre son prix moyen, son coût d'ingrédients d'après la fiche technique, sa marge, sa part des salaires et des charges, puis ce qu'il rapporte avant et après impôt, au total et par plat. Choisissez un jour pour voir la journée.",
        href: "/finance/benefice",
      },
      {
        text: "Le coût des ingrédients suit les derniers prix d'achat : dès que les factures Pennylane sont lues, une entrecôte à 5 € HT le kilo, les pommes de terre et le poivre mettent la fiche à jour toute seule.",
      },
      {
        text: "ALTAIR montre aussi l'écart entre le coût des fiches et les marchandises réellement achetées ou consommées (pertes, offerts, portions), et la liste des produits vendus sans fiche.",
      },
    ],
  },
  {
    version: "0.140.0",
    date: "2026-12-01",
    title: "Objectifs du budget calculés depuis l'an dernier",
    highlights: [
      {
        text: "Dans le budget, choisissez une base (même mois de l'an dernier ou mois précédent) et un pourcentage, par exemple +5 % : ALTAIR calcule seul le chiffre d'affaires, les couverts, les charges, le food cost, le beverage cost et le labor cost visés.",
        href: "/finance/budget",
      },
      {
        text: "Les achats et les salaires suivent le chiffre d'affaires ; le loyer, l'énergie et les autres charges fixes restent au niveau de la base. Le nombre de jours du mois est pris en compte.",
      },
      {
        text: "Objectif jour par jour : chaque jour est comparé au même jour de la semaine de l'an dernier (J−364), plus votre pourcentage. Un clic enregistre les objectifs du mois, ou de chaque mois jusqu'en décembre.",
      },
    ],
  },
  {
    version: "0.139.0",
    date: "2026-12-01",
    title: "Vos catégories Pennylane rangées toutes seules",
    highlights: [
      {
        text: "Une fois Pennylane relié, ALTAIR lit la catégorie de chaque facture fournisseur et de chaque opération bancaire (Food, Beverage, Loyers, Énergie, Assurance, Logiciels…) et la range dans le bon poste : achats alimentaires, boissons, loyer, énergie… Le résultat et le bénéfice se remplissent tout seuls, sans double comptage avec les achats déjà dans ALTAIR.",
        href: "/finance/categories-pennylane",
      },
      {
        text: "Les factures « Non catégorisé » sont signalées avec leur montant : catégorisez-les dans Pennylane, ALTAIR les relit à la synchronisation suivante. Une correspondance se change à la main seulement en secours.",
      },
      {
        text: "Une charge saisie à la main (loyer, énergie…) est remplacée par la facture Pennylane du même mois : la saisie reste un secours.",
      },
    ],
  },
  {
    version: "0.138.0",
    date: "2026-12-01",
    title: "Combien vous gagnez, à l'heure, au jour, à la semaine et au mois",
    highlights: [
      {
        text: "Nouvelle page Finance › Bénéfice : votre bénéfice avant et après impôt, calculé tout seul à partir des ventes de la caisse, des achats et inventaires, de la masse salariale (planning, pointages, contrats) et des charges. Choisissez l'heure, le jour, la semaine ou le mois.",
        href: "/finance/benefice",
      },
      {
        text: "Comparez en un clic avec le même jour l'an dernier (un mardi face à un mardi), la même date l'an dernier ou la période précédente : l'écart s'affiche à chaque ligne.",
      },
      {
        text: "L'impôt sur les sociétés est estimé avec 15 % jusqu'à 42 500 € de bénéfice par an puis 25 %. Ces taux se modifient société par société et restent à confirmer par votre expert-comptable. Ce n'est pas le résultat comptable : Pennylane fait foi.",
      },
      {
        text: "Le détail heure par heure se remplit avec l'heure de chaque ticket de caisse ; dès que la caisse sera reliée, il se mettra à jour sans rien saisir.",
      },
    ],
  },
  {
    version: "0.137.0",
    date: "2026-12-01",
    title: "DPAE en un clic depuis la fiche salarié",
    highlights: [
      {
        text: "Sur la fiche d'un salarié, onglet Contrats : le bouton « Déclarer la DPAE » prépare la déclaration préalable à l'embauche avec tout ce que vous avez déjà saisi (employeur, salarié, contrat). Rien à ressaisir, et elle est rangée tout de suite dans le dossier du salarié.",
        href: "/equipe",
      },
      {
        text: "S'il manque une information (code APE, service de santé au travail, sexe, département de naissance…), ALTAIR vous dit exactement laquelle avant de préparer quoi que ce soit. La fiche salarié a maintenant le département de naissance, et le contrat l'heure d'embauche.",
      },
      {
        text: "Vous déposez la DPAE sur net-entreprises.fr ou urssaf.fr, puis « Ranger l'accusé de réception » : l'accusé est classé dans le dossier du salarié et la DPAE passe à « enregistrée ». L'envoi direct à l'URSSAF viendra quand l'URSSAF aura habilité ALTAIR à son API DPAE : rien ne lui est envoyé d'ici là.",
      },
    ],
  },
  {
    version: "0.136.0",
    date: "2026-11-30",
    title: "HACCP automatique",
    highlights: [
      {
        text: "Sondes de température : une sonde connectée envoie elle-même la température d'un frigo ; chaque mesure devient un relevé HACCP, sans saisie. Le branchement est prêt, il reste à choisir un modèle de sonde compatible.",
        href: "/haccp/sondes",
      },
      {
        text: "Nouveau registre des actions correctives : ALTAIR y ouvre tout seul chaque écart (sonde hors plage ou muette, relevés ou nettoyage de la veille oubliés, produit à DLC dépassée encore en stock). L'équipe note l'action menée pour le clore.",
        href: "/haccp/actions-correctives",
      },
      {
        text: "Le nettoyage du jour est réparti automatiquement entre les personnes de cuisine présentes au planning : chacun voit « mes postes » sur la page HACCP.",
        href: "/haccp",
      },
      {
        text: "Un contrôle à réception avec produit, DLC et quantité ajoute le lot dans Stocks › Dates limites (plus de double saisie), et « Retrouver un lot » rassemble livraison, étiquettes et stock en cas de rappel produit.",
        href: "/haccp/tracabilite/lot",
      },
      {
        text: "Produits entamés et préparations maison : la date notée sur l'étiquette d'ouverture suffit, ALTAIR les rappelle la veille et le jour de leur DLC sur la page HACCP et dans les alertes.",
        href: "/haccp",
      },
      {
        text: "Les jours sans personne au planning ne comptent pas comme des oublis. Les plages de température et les actions à mener restent à valider par un professionnel.",
      },
    ],
  },
  {
    version: "0.135.0",
    date: "2026-12-01",
    title: "Masse salariale : primes et repas comptés",
    highlights: [
      {
        text: "Ajoutez une prime (fin d'année, objectif, exceptionnelle) dans Finance › Masse salariale : elle s'ajoute au coût du jour, charges comprises.",
        href: "/finance/masse-salariale",
      },
      {
        text: "Les repas pris sur place, validés au planning, sont comptés tout seuls dès que vous renseignez la valeur d'un repas (à valider par votre expert-comptable).",
      },
    ],
  },
  {
    version: "0.134.0",
    date: "2026-12-01",
    title: "Masse salariale : prévu et réel, bandeau du planning, salaire calculé",
    highlights: [
      {
        text: "Au-dessus du planning, un bandeau donne pour chaque jour et pour la semaine : ventes budgétées, heures planifiées face aux heures max, heures supplémentaires, productivité (€ par heure), coût des shifts selon le contrat de chaque salarié (majorations et charges comprises) et coût en % des ventes. Il se recalcule à chaque modification.",
        href: "/planning",
      },
      {
        text: "Les ventes budgétées se remplissent toutes seules : CA prévu de la semaine réparti selon l'an dernier, sinon la prévision ALTAIR, sinon budget du mois, sinon ventes N-1. Vous pouvez corriger un jour si besoin.",
      },
      {
        text: "Renseignez une fois votre productivité minimale (€ HT par heure) dans Finance › Masse salariale : ALTAIR en déduit les heures max de chaque jour.",
        href: "/finance/masse-salariale",
      },
      {
        text: "Dans un contrat, saisissez le taux horaire brut ou le salaire mensuel brut : l'autre se calcule aussitôt (35 h = 151,67 h ; 39 h et 42 h avec les heures majorées de la convention HCR).",
        href: "/equipe",
      },
      {
        text: "La page Masse salariale compare le coût prévu par le planning au coût réel (heures validées ou pointées), charges patronales comprises, avec l'écart et une projection jusqu'à la fin de la période.",
        href: "/finance/masse-salariale",
      },
      {
        text: "Le ratio masse salariale / chiffre d'affaires est calculé jour par jour : les jours au-dessus de votre seuil sont signalés.",
        href: "/finance/masse-salariale?p=mois",
      },
      {
        text: "Détail par jour, par semaine et par équipe (Salle, Cuisine…), et périodes rapides : cette semaine, la semaine prochaine, ce mois, le mois précédent.",
      },
      { text: "Le planning affiche aussi le coût chargé de la semaine à côté du coût brut.", href: "/planning" },
      {
        text: "Ce sont des estimations de gestion : le taux de charges est à valider par votre expert-comptable, la paie reste celle du cabinet.",
      },
      {
        text: "Le coût prévu et le coût réel de la masse salariale comptent maintenant les heures majorées (heures complémentaires, heures supplémentaires HCR, heures des contrats 39 h et 42 h), comme le bandeau du planning. Taux à valider par votre expert-comptable.",
        href: "/finance/masse-salariale",
      },
    ],
  },
  {
    version: "0.133.0",
    date: "2026-11-30",
    title: "Actualités Google préparées pour vous",
    highlights: [
      {
        text: "Nouveau dans Réputation : les actualités de votre fiche Google. Choisissez les jours (ou combien par semaine) et l'heure : ALTAIR prépare chaque actualité à partir de votre menu du jour, de vos événements, de vos fermetures, de vos plats les plus vendus, des fêtes à venir ou d'un bel avis client.",
        href: "/reputation/actualites",
      },
      {
        text: "Si l'IA est activée, elle propose le texte et explique pourquoi ; sinon ALTAIR utilise ses modèles. Vous relisez, modifiez, ajoutez une image du Studio, puis validez. La publication sans validation existe, mais elle est désactivée tant que vous ne l'activez pas.",
        href: "/reputation/actualites/reglages",
      },
      {
        text: "Google doit d'abord ouvrir l'accès à ALTAIR : en attendant, tout se prépare et se valide, mais rien n'est publié. Un mot interdit bloque toujours la publication.",
      },
    ],
  },
  {
    version: "0.132.0",
    date: "2026-11-30",
    title: "Réponses automatiques aux avis Google",
    highlights: [
      {
        text: "Une fois votre compte Google relié (bouton « Se connecter avec Google », le même pour tout ALTAIR), choisissez la fiche Google de chaque restaurant : vos avis Google arrivent tout seuls dans Réputation, sans import.",
        href: "/reputation/google",
      },
      {
        text: "Pour chaque nombre d'étoiles, choisissez si la réponse préparée part automatiquement sur Google. C'est désactivé tant que vous ne l'activez pas, et une réponse avec un mot interdit n'est jamais publiée.",
        href: "/reputation/reponses",
      },
      {
        text: "Google doit d'abord accorder l'accès à ALTAIR : la page indique les étapes à suivre. Tant que cet accès n'est pas accordé, rien n'est publié. Si vous déconnectez votre compte Google, les réponses prévues sont annulées et la publication automatique s'arrête.",
      },
    ],
  },
  {
    version: "0.131.0",
    date: "2026-11-30",
    title: "Le résumé du groupe aussi par SMS",
    highlights: [
      {
        text: "Le résumé programmé de vos établissements peut aussi arriver par SMS ou sur votre téléphone : chiffre d'affaires, évolution et alertes urgentes en une ligne, avec le lien vers le détail. Activez-le dans Notifications, sujet « Résumé du groupe ».",
        href: "/groupe/resume",
      },
      {
        text: "Les SMS restent simulés tant qu'aucun prestataire n'est choisi : rien n'est envoyé ni facturé.",
        href: "/notifications",
      },
    ],
  },
  {
    version: "0.130.0",
    date: "2026-11-30",
    title: "Toutes vos notifications au même endroit",
    highlights: [
      {
        text: "Choisissez, sujet par sujet, où ALTAIR vous prévient : dans ALTAIR, par e-mail, sur votre téléphone ou ordinateur (notification de l'application), ou par SMS.",
        href: "/notifications/preferences",
      },
      {
        text: "Activez les notifications sur votre téléphone en un bouton : planning publié, absence acceptée, réservation en ligne, avis à traiter arrivent tout de suite.",
        href: "/notifications/preferences",
      },
      {
        text: "L'historique des envois montre ce qui est parti, sur quel canal, et pourquoi quelque chose n'est pas parti.",
        href: "/notifications/historique",
      },
      {
        text: "La direction peut personnaliser le texte des e-mails, notifications et SMS.",
        href: "/notifications/modeles",
      },
    ],
    fixes: ["Les SMS sont simulés tant qu'aucun prestataire n'est choisi : rien n'est envoyé ni facturé."],
  },
  {
    version: "0.129.0",
    date: "2026-11-30",
    title: "Documents RH sans papier",
    highlights: [
      {
        text: "Tracez une fois la signature de l'employeur dans Équipe › Mentions employeur : elle est apposée toute seule sur les contrats, avenants, attestations, certificats et courriers générés.",
        href: "/equipe/employeur",
      },
      {
        text: "Vos salariés signent maintenant au doigt sur leur téléphone ou la tablette : leur signature tracée apparaît sur l'exemplaire signé, en plus du code reçu par e-mail.",
      },
      {
        text: "Nouveau : le reçu pour solde de tout compte (montants du dernier bulletin, total en lettres) et le relevé d'heures du mois (planning, pointages et absences), tous deux à faire signer en ligne.",
      },
      { text: "Un salarié n'a pas signé ? ALTAIR le relance tout seul par e-mail 3 puis 7 jours après l'envoi." },
      {
        text: "Onglet Documents de chaque salarié : le dossier numérique montre les pièces présentes et manquantes (contrat signé, DPAE, pièce d'identité, titre de travail, visite médicale…), avec l'échéance du titre de séjour.",
      },
    ],
  },
  {
    version: "0.128.0",
    date: "2026-11-30",
    title: "Réservations TheFork, OpenTable et Google dans l'agenda",
    highlights: [
      {
        text: "Nouvel écran Réservations › Plateformes : les réservations prises sur TheFork, OpenTable et Google arriveront seules dans votre agenda, sans doublon, avec leurs modifications et annulations, dès que chaque plateforme donne son accès partenaire (pas encore le cas aujourd'hui).",
        href: "/reservations/plateformes",
      },
      {
        text: "Un client déjà installé en salle n'est jamais modifié par une plateforme, et ALTAIR n'envoie aucun e-mail en double : la plateforme confirme elle-même.",
      },
      {
        text: "En attendant l'accès des plateformes, un fichier de secours permet de verser leurs réservations sans les ressaisir.",
      },
    ],
  },
  {
    version: "0.127.0",
    date: "2026-11-30",
    title: "Le service du jour sans papier",
    highlights: [
      {
        text: "Nouvelle page « Mon service » : chacun voit ce qui lui revient aujourd'hui, attribué tout seul depuis le planning (l'ouverture à qui arrive le premier, la fermeture à qui part le dernier, les tâches de son équipe).",
        href: "/service",
      },
      {
        text: "Check-lists d'ouverture et de fermeture pour la cuisine et la salle, avec photo de preuve sur les points importants (alarme, gaz coupé…). Une tâche peut aussi exiger une photo.",
        href: "/haccp/checklists",
      },
      {
        text: "Une check-list pas faite à l'heure ? La personne désignée par le planning reçoit un rappel dans la cloche, puis les responsables 30 minutes plus tard.",
      },
      {
        text: "Comptage de caisse à la fermeture : on compte billets et pièces, le total se fait tout seul (sans fond de caisse). La direction voit l'écart avec les espèces des ventes, moins les sorties d'espèces notées dans la journée (fournisseur payé en liquide, dépôt en banque…).",
        href: "/service/caisse",
      },
      {
        text: "Cahier de liaison entre les services (lu par qui, à traiter, photo) et registre des incidents (client, accident, casse, vol…) : tout remonte dans le rapport de fermeture du jour.",
        href: "/service/liaison",
      },
    ],
  },
  {
    version: "0.126.0",
    date: "2026-11-30",
    title: "Comptes à relier : la mise en route sans saisie",
    highlights: [
      {
        text: "Nouvel écran « Comptes à relier » : toutes les sources de vos chiffres au même endroit (entreprise, Pennylane, caisse, banque, Google, e-mail, Instagram et Facebook, plateformes de réservation), avec leur état réel et ce que chacune remplit toute seule.",
        href: "/connect/comptes",
      },
      {
        text: "Tapez seulement votre SIRET : adresse, code APE, convention collective, raison sociale et dirigeant sont repris de l'annuaire public des entreprises. Ce que vous aviez déjà saisi n'est jamais remplacé.",
      },
      {
        text: "Connexion à Google en un clic (« Se connecter avec Google »), sans mot de passe à copier. Elle s'activera dès que l'application Google d'ALTAIR sera créée ; d'ici là, l'écran l'indique « en attente ».",
      },
      { text: "La liste « Bien démarrer » commence maintenant par « Relier vos comptes »." },
    ],
  },
  {
    version: "0.125.0",
    date: "2026-11-30",
    title: "Bouton « Réserver » au choix",
    highlights: [
      {
        text: "Collez une seule fois un lien ALTAIR derrière le bouton « Réserver » d'Instagram, de votre fiche Google et de votre site. Vous choisissez ensuite dans ALTAIR où il mène : votre page de réservation ALTAIR, TheFork, OpenTable ou Zenchef, et vous pouvez changer quand vous voulez.",
        href: "/reservations/horaires",
      },
      {
        text: "Les réservations faites sur la page ALTAIR depuis Google ou Instagram arrivent toutes seules dans l'agenda avec leur origine. Vous voyez aussi le nombre de clics sur chaque bouton.",
      },
      {
        text: "Celles prises directement sur TheFork, OpenTable ou Zenchef restent chez eux pour l'instant : ALTAIR n'a pas encore d'accès partenaire vérifié.",
      },
    ],
  },
  {
    version: "0.124.0",
    date: "2026-11-30",
    title: "Instagram et Facebook : publications planifiées et automatiques",
    highlights: [
      {
        text: "Nouveau module Réseaux sociaux : programmez un visuel du Studio sur Instagram et Facebook au jour et à l'heure choisis, et suivez tout dans un calendrier.",
        href: "/reseaux-sociaux",
      },
      {
        text: "ALTAIR peut préparer tout seul vos publications : menu du jour, événements, fermetures exceptionnelles et beaux avis clients, à valider d'un geste ou publiés directement. Les images sont dessinées automatiquement à vos couleurs, et la cloche vous prévient quand une publication attend votre accord.",
        href: "/reseaux-sociaux/reglages",
      },
      {
        text: "Les statistiques de chaque publication (personnes touchées, réactions, commentaires) s'afficheront ici. La publication démarrera dès que l'accès Meta sera accordé : en attendant, rien n'est publié.",
        href: "/reseaux-sociaux/statistiques",
      },
    ],
  },
  {
    version: "0.123.0",
    date: "2026-11-30",
    title: "Résumé du groupe envoyé par e-mail",
    highlights: [
      {
        text: "Recevez le résumé du groupe par e-mail automatiquement : choisissez la fréquence, le jour, l'heure et les destinataires parmi les membres de l'équipe. Les gérants peuvent aussi le programmer.",
        href: "/groupe/resume",
      },
    ],
  },
  {
    version: "0.122.0",
    date: "2026-11-30",
    title: "Suppression d'une société, d'une participation et d'une idée",
    highlights: [
      {
        text: "Une idée peut maintenant être supprimée par la direction ou par son auteur, après confirmation.",
        href: "/idees",
      },
      {
        text: "Une participation entre deux sociétés peut être retirée depuis Administration. Quand une suppression est impossible (dernier établissement, seule société), la page explique pourquoi et quoi faire.",
        href: "/administration",
      },
      {
        text: "Vous pouvez supprimer une société de votre compte depuis Administration : ALTAIR montre d'abord tout ce qui sera effacé et vous demande de retaper son nom.",
        href: "/administration",
      },
      {
        text: "La société, ses établissements et toutes leurs données sont effacés en une fois ; le journal d'audit est conservé. La suppression d'un seul établissement reste disponible.",
      },
    ],
  },
  {
    version: "0.121.0",
    date: "2026-11-30",
    title: "Application salarié : pointer depuis son téléphone et échanger ses shifts",
    highlights: [
      {
        text: "Vos salariés pointent depuis leur téléphone (ALTAIR installé sur l'écran d'accueil). Posez une zone autour du restaurant : en dehors, le pointage est refusé. ALTAIR ne garde jamais leur position, seulement la distance.",
        href: "/pointeuse/telephone",
      },
      {
        text: "Un salarié peut donner un de ses shifts à un collègue ou l'échanger contre un des siens : le collègue accepte, puis vous validez, et le planning se met à jour tout seul.",
        href: "/equipe/demandes",
      },
      {
        text: "Chaque matin, ALTAIR peut reporter les heures pointées de la veille dans le planning : elles alimentent les compteurs et la masse salariale réelle sans saisie.",
        href: "/pointeuse/telephone",
      },
      { text: "Côté salarié, la barre du bas devient : Planning, Pointer, Échanges, Messages, Profil.", href: "/moi" },
    ],
    fixes: [
      "Dans le planning publié vu par un salarié, les heures réellement pointées des collègues ne sont plus transmises : chacun ne voit que les siennes.",
    ],
  },
  {
    version: "0.120.0",
    date: "2026-11-30",
    title: "Compteurs de congés payés et repos compensateur",
    highlights: [
      {
        text: "Nouvelle page « Compteurs de congés payés » : pour chaque salarié, acquis, pris et solde N-1 et N, solde total et congés déjà posés à venir, avec filtres par établissement et par contrat, recherche et export CSV. Les soldes négatifs sont en rouge.",
        href: "/equipe/conges",
      },
      {
        text: "Tout se calcule seul à partir des contrats et du planning : 2,5 jours par mois (ou 2,08 en jours ouvrés, au choix), période du 1er juin au 31 mai, arrondi à l'entier supérieur, arrêt maladie et congé sans solde pris en compte. Les CP pris s'imputent d'abord sur N-1.",
      },
      {
        text: "Détail par salarié : mois par mois, congés comptés, reprise d'un ancien solde si besoin (motif obligatoire, journalisée).",
      },
      {
        text: "Repos compensateur : si vous convertissez les heures supplémentaires en repos, chaque semaine terminée crédite ses heures sup majorées d'après les heures validées ou pointées ; un jour de récupération au planning est décompté.",
      },
      {
        text: "Les demandes d'absence affichent le solde du salarié avant d'accepter, et chaque salarié voit son solde dans son espace.",
        href: "/equipe/demandes",
      },
    ],
  },
  {
    version: "0.119.0",
    date: "2026-11-30",
    title: "Tableau de bord du groupe",
    highlights: [
      {
        text: "Nouvelle page « Groupe » : tous vos établissements et sociétés côte à côte (chiffre d'affaires, couverts, ticket moyen, marges, food cost, masse salariale, objectif du mois, trésorerie, note des avis, conformité, alertes du jour), avec le total de chaque société et de l'ensemble.",
        href: "/groupe",
      },
      {
        text: "Comparez avec la période précédente ou la même période l'an dernier ; le meilleur et le moins bon établissement sont signalés pour chaque indicateur, et un clic ouvre le détail du module.",
        href: "/groupe",
      },
      {
        text: "Le résumé de la semaine du lundi est prêt à lire : ALTAIR le prépare mais ne l'envoie pas encore par e-mail.",
        href: "/groupe/resume",
      },
    ],
  },
  {
    version: "0.118.0",
    date: "2026-11-30",
    title: "Recommandations : ignorer ou marquer comme traitées",
    highlights: [
      {
        text: "Une recommandation qui ne vous concerne pas ? Ignorez-la avec une raison, pour 7, 30 ou 90 jours. Elle revient ensuite seulement si les chiffres la justifient encore.",
        href: "/intelligence/recommandations",
      },
      {
        text: "Une fois l'e-mail envoyé ou le nouveau prix appliqué, la recommandation passe dans « Traitées récemment » : votre liste ne montre que ce qui reste à faire.",
        href: "/intelligence/recommandations",
      },
    ],
  },
  {
    version: "0.117.0",
    date: "2026-11-30",
    title: "Nouveau prix d'un plat proposé par ALTAIR",
    highlights: [
      {
        text: "Pour un plat très vendu mais peu rentable, cliquez sur « Préparer le nouveau prix » : ALTAIR propose un prix TTC qui rejoint la marge moyenne de vos plats, avec le calcul.",
        href: "/intelligence/recommandations",
      },
      {
        text: "Ajustez le prix puis appliquez-le à la fiche technique en un clic. La caisse n'est pas modifiée : changez aussi le prix dans Cashpad.",
        href: "/intelligence/actions",
      },
    ],
  },
  {
    version: "0.116.0",
    date: "2026-11-30",
    title: "Masquer ou supprimer un salarié",
    highlights: [
      {
        text: "Sur la fiche d'un salarié, « Masquer du planning » : il reste dans l'équipe et le registre, mais n'encombre plus le planning tant que rien ne lui est posé.",
        href: "/equipe",
      },
      {
        text: "Une fiche créée par erreur (sans contrat, pointage ni document) peut être supprimée définitivement. Les autres se sortent des effectifs, comme la loi l'exige.",
      },
    ],
  },
  {
    version: "0.115.0",
    date: "2026-11-30",
    title: "Planning plus rapide",
    highlights: [
      {
        text: "Glissez un shift à la souris vers une autre personne ou un autre jour (Alt ou Ctrl pour le copier). Dans la vue Jour, faites glisser la barre pour décaler les horaires, ou son bord droit pour changer la fin.",
        href: "/planning",
      },
      {
        text: "Shifts prédéfinis (Matin, Fermeture…) : créez-les une fois, puis glissez-les sur le planning ou ajoutez-les en un clic. ALTAIR vous propose vos horaires les plus fréquents.",
        href: "/planning/modeles",
      },
      {
        text: "Couleurs par shift, salle et cuisine séparées par un bandeau dans la même vue (avec un filtre par équipe), numéro de semaine, heures du contrat, écart et cumul d'heures pour chaque salarié, bandeaux de repos et de congés.",
      },
      {
        text: "Supprimez les shifts de plusieurs personnes sur plusieurs jours en une fois, imprimez le planning en PDF (toutes équipes ou une seule) et dépubliez une semaine : les salariés sont prévenus par e-mail, à la publication comme au retrait.",
      },
      {
        text: "Sous le planning, les responsables voient les heures réellement pointées à la pointeuse. Les salariés ne les voient pas.",
      },
    ],
  },
  {
    version: "0.114.0",
    date: "2026-11-30",
    title: "Rôles et accès sur mesure",
    highlights: [
      {
        text: "Nouveaux rôles : RH et planning, Contrôleur de gestion et Achats, en plus de Salarié, Responsable, Directeur et Propriétaire. Chacun ne voit que ce qui le concerne.",
        href: "/administration",
      },
      {
        text: "Le propriétaire garde tous les accès et peut ajouter ou retirer chaque accès à une personne précise (par exemple montrer la banque à un responsable, ou lui retirer le marketing) : Administration, « Ajouter ou retirer des accès ».",
      },
      {
        text: "Sur la fiche d'un salarié, trois types d'accès : espace salarié complet, HACCP seulement, ou RH et planning. Un responsable ne peut pas donner un accès plus large que le sien.",
      },
    ],
  },
  {
    version: "0.113.0",
    date: "2026-11-30",
    title: "Menus prédéfinis et menus d'événement",
    highlights: [
      {
        text: "Créez vos menus une fois pour toutes dans Commercial › Menus prédéfinis : formules de la carte, menus de groupe et menus d'événement (Noël, Saint-Valentin, Nouvel An…), avec prix par personne, nombre de convives et dates. Les dates des grandes occasions sont proposées toutes seules.",
        href: "/commercial/menus",
      },
      {
        text: "Sur chaque demande de groupe, ALTAIR propose les menus qui correspondent à la date, au nombre de personnes et au budget. Un clic pour retenir un menu, un clic pour le devis déjà rempli.",
      },
      {
        text: "Vos clients voient vos menus de groupe et d'événement sur le formulaire de demande en ligne et peuvent en choisir un : la demande arrive avec le menu retenu.",
      },
    ],
  },
  {
    version: "0.112.0",
    date: "2026-11-30",
    title: "Référencement",
    highlights: [
      {
        text: "Nouveau module Référencement : une seule fiche de votre restaurant, remplie automatiquement avec vos données (adresse, horaires de réservation, réservation en ligne, avis), à reprendre à l'identique sur Google, Apple Plans, Bing, TheFork, Tripadvisor et votre site.",
        href: "/referencement",
      },
      {
        text: "Un score de visibilité vous dit quoi faire pour être mieux trouvé : description, mots-clés locaux, horaires, réponses aux avis, présence sur les annuaires.",
      },
      {
        text: "Le balisage pour Google et les assistants IA est généré tout seul, à coller sur votre site. Si votre téléphone ou votre adresse change, ALTAIR signale les annuaires à corriger.",
      },
    ],
  },
  {
    version: "0.111.0",
    date: "2026-11-30",
    title: "Campagnes suggérées et version SMS",
    highlights: [
      {
        text: "Marketing propose chaque jour les campagnes utiles d'après vos clients : habitués à faire revenir, anniversaires, récompenses de fidélité, nouveaux clients. Un clic ouvre la campagne déjà rédigée, à relire.",
        href: "/marketing",
      },
      {
        text: "Ajoutez une version SMS à une campagne : ALTAIR n'envoie pas de SMS, mais exporte les numéros des clients d'accord SMS avec le message personnalisé pour votre outil d'envoi.",
      },
      {
        text: "Une campagne envoyée affiche le chiffre estimé qu'elle a généré : couverts réservés par les destinataires dans les 30 jours × votre panier moyen (estimation, pas un chiffre comptable).",
      },
    ],
  },
  {
    version: "0.110.0",
    date: "2026-11-30",
    title: "Analyse de la clientèle",
    highlights: [
      {
        text: "Nouvelle page Clients › Analyse : clients venus sur 12 mois, nouveaux clients, taux de retour, visites par client, jours entre deux visites et taux de non-venue, calculés tout seuls à partir des réservations.",
        href: "/clients/analyse",
      },
      {
        text: "La liste des habitués qui ne sont pas revenus depuis 90 jours, avec ceux que vous pouvez joindre par e-mail, et vos meilleurs clients de l'année.",
      },
      {
        text: "Croisement avec vos ventes importées : part des couverts servis à des clients connus et chiffre estimé qu'ils représentent (estimation, pas un chiffre comptable).",
      },
    ],
  },
  {
    version: "0.109.0",
    date: "2026-11-30",
    title: "Programme de fidélité",
    highlights: [
      {
        text: "Lancez un programme de fidélité par établissement : une récompense (dessert offert, coupe de champagne…) toutes les N visites. Les visites se comptent toutes seules à partir des réservations honorées, sans rien saisir.",
        href: "/clients/fidelite",
      },
      {
        text: "La fiche client affiche sa carte de fidélité : visites, récompense disponible, bouton « Remettre » et historique. Une visite sans réservation peut être ajoutée à la main, avec un motif.",
      },
      {
        text: "Deux nouveaux publics de campagne : « Récompense de fidélité à offrir » et « À une visite d'une récompense ».",
        href: "/marketing/nouvelle",
      },
    ],
  },
  {
    version: "0.108.0",
    date: "2026-11-30",
    title: "Configuration guidée, sans saisie",
    highlights: [
      {
        text: "Une nouvelle page « Configuration guidée » reprend toutes les étapes de mise en route, en 5 phases, avec votre pourcentage d'avancement et la prochaine chose à faire.",
        href: "/configuration",
      },
      {
        text: "ALTAIR liste ce qui manque, établissement par établissement : SIRET, code APE, convention collective, adresse, horaires.",
      },
      { text: "Réglez en une fois le type d'établissement et les horaires du midi et du soir." },
      {
        text: "Une étape ne vous concerne pas (pas de salarié, pas de Pennylane…) ? Cliquez « Pas concerné » : elle compte comme terminée, et vous pouvez revenir dessus.",
      },
      {
        text: "Votre carte se crée toute seule à partir des ventes déjà importées : chaque produit vendu devient une fiche à son dernier prix, déjà reliée aux ventes. Vous cochez et validez.",
        href: "/configuration/carte",
      },
      {
        text: "Vos fournisseurs sont repris des factures Pennylane, ou d'un fichier exporté de votre comptabilité.",
        href: "/configuration/fournisseurs",
      },
      {
        text: "Importez tous vos salariés d'un coup depuis un fichier de votre logiciel de paie ou d'un tableur, avec un aperçu avant de valider.",
        href: "/configuration/salaries",
      },
    ],
  },
  {
    version: "0.107.0",
    date: "2026-11-30",
    title: "Pages plus rapides sur de gros volumes",
    highlights: [
      {
        text: "Le tableau de bord s'affiche deux fois plus vite avec un historique de ventes important (5 s ramenées à 2,3 s pour 550 000 lignes de ventes), le résultat estimé et les simulations d'investissement aussi.",
        href: "/",
      },
      { text: "Les calculs restent exacts au centime : ils sont seulement faits plus efficacement." },
    ],
  },
  {
    version: "0.106.0",
    date: "2026-11-30",
    title: "Inventaire : stock attendu selon les ventes",
    highlights: [
      {
        text: "Pendant un inventaire, chaque produit associé à une fiche affiche aussi le stock attendu d'après les ventes de caisse, pour repérer tout de suite un écart.",
        href: "/stocks/inventaires",
      },
    ],
  },
  {
    version: "0.105.0",
    date: "2026-11-30",
    title: "Associations ventes ↔ fiches datées",
    highlights: [
      {
        text: "Quand vous changez la fiche associée à un produit vendu, le changement s'applique à partir d'aujourd'hui : les ventes d'avant gardent l'ancienne fiche, et votre stock théorique passé ne bouge plus.",
        href: "/menus/correspondances",
      },
      {
        text: "Pour corriger une erreur, choisissez « Toutes les ventes (correction) » : l'association s'applique alors aussi au passé.",
      },
    ],
  },
  {
    version: "0.104.0",
    date: "2026-11-30",
    title: "Demande d'avoir préremplie depuis Pennylane",
    highlights: [
      {
        text: "Quand la facture Pennylane d'une commande affiche un prix plus élevé que celui commandé, ou une quantité supérieure à ce qui a été reçu, la demande d'avoir reprend ces lignes toute seule, avec le détail de l'écart.",
        href: "/achats/avoirs",
      },
    ],
  },
  {
    version: "0.103.0",
    date: "2026-11-30",
    title: "Contrôle fournisseur au centime près, dates limites automatiques",
    highlights: [
      {
        text: "À la livraison, photographiez le bon de livraison depuis la commande : ALTAIR le lit tout seul et compare chaque ligne à votre commande. Produit manquant, quantité différente, prix différent au centime, produit non commandé : tout est signalé immédiatement.",
        href: "/achats/commandes",
      },
      { text: "La réception se remplit toute seule avec ce qui est écrit sur le bon : vous vérifiez et validez." },
      {
        text: "Dès que Pennylane est connecté, la facture du fournisseur est retrouvée et comparée ligne à ligne aux prix de votre commande, sans rien saisir.",
      },
      {
        text: "Chaque écart arrive en notification, dans le centre d'alertes, et peut déclencher une automatisation. La lecture utilise la clé d'IA de l'assistant (même plafond mensuel).",
      },
      {
        text: "Quand vous déclarez une perte « péremption », les lots déjà périmés de ce produit sont clos automatiquement, du plus ancien au plus récent, à hauteur de la quantité jetée. Si vous annulez la perte, ils se rouvrent.",
        href: "/stocks/dates-limites",
      },
      {
        text: "Quand vous validez un inventaire, les lots que le stock compté ne couvre plus (les plus anciens partent en premier) sont clos « écoulé ». Plus rien à fermer à la main.",
      },
    ],
  },
  {
    version: "0.102.0",
    date: "2026-11-30",
    title: "Ventes détaillées, import automatique et serveurs reliés à l'équipe",
    highlights: [
      {
        text: "Nouvelle page Ventes détaillées : produits les plus vendus (quantité, prix moyen, présence dans les tickets, évolution), affluence par jour et par heure, ventes par service, par serveur, par table (rotation) et par canal, comparées à la période précédente ou à l'an dernier.",
        href: "/ventes/analyse",
      },
      {
        text: "Retrouvez chaque ticket avec ses articles, ses remises, ses offerts et ses paiements. Recherche par numéro, produit ou code article, et repérage des tickets à vérifier (annulations, remboursements, paiements différents du total).",
        href: "/ventes/tickets",
      },
      {
        text: "Importez l'export de votre caisse tel quel : la première fois, ALTAIR vous propose l'association des colonnes ; ensuite, chaque fichier du même format s'importe sans rien saisir.",
        href: "/ventes",
      },
      {
        text: "Les tickets se retrouvent aussi dans la recherche générale, et la page Résultat mène directement au détail des ventes.",
      },
      {
        text: "Chaque nom de serveur de votre caisse est relié tout seul à sa fiche salarié quand le prénom ou le nom suffit. Sinon, vous choisissez une seule fois et ALTAIR s'en souvient.",
        href: "/ventes/serveurs",
      },
      {
        text: "Nouveau classement des serveurs : chiffre d'affaires, tickets, ticket moyen, heures travaillées et CA par heure, calculés avec les heures validées, pointées ou planifiées, sans rien saisir.",
      },
      {
        text: "Un nom de caisse partagé peut être marqué « pas un salarié ». Les chiffres restent des estimations de gestion, jamais une évaluation officielle.",
      },
    ],
  },
  {
    version: "0.101.0",
    date: "2026-11-30",
    title: "Centre des connexions",
    highlights: [
      {
        text: "Chaque service a maintenant sa fiche dans ALTAIR Connect : état de santé, dernière et prochaine synchronisation, erreurs, données récupérées, données manquantes et historique des synchronisations.",
        href: "/connect",
      },
      {
        text: "Pennylane peut se synchroniser tout seul (toutes les heures à une fois par semaine). En cas d'erreur, ALTAIR réessaie de lui-même avec un délai croissant, puis s'arrête après 6 échecs et vous le signale.",
        href: "/connect/pennylane",
      },
      {
        text: "Déconnecter un service efface son accès, toutes les données lues et l'historique de ses synchronisations. Rien n'est supprimé chez l'éditeur.",
      },
      {
        text: "Le catalogue liste désormais 39 services (caisses Lightspeed, Zelty, L'Addition, Tiller, Square, SumUp, Innovorder, Zenchef, Outlook, Tripadvisor…). Aucun n'est annoncé comme connecté tant qu'un vrai test n'a pas réussi.",
      },
    ],
  },
  {
    version: "0.100.0",
    date: "2026-11-30",
    title: "E-mails de négociation préparés pour vous",
    highlights: [
      {
        text: "Sur une recommandation d'achat (hausse de prix, offre moins chère), cliquez sur « Préparer l'e-mail au fournisseur » : ALTAIR rédige la demande avec vos prix et vos volumes.",
        href: "/intelligence/recommandations",
      },
      {
        text: "Relisez et corrigez l'e-mail dans « Actions à valider », puis envoyez-le par votre Gmail connecté, ou écartez-le. Rien ne part sans vous.",
        href: "/intelligence/actions",
      },
    ],
  },
  {
    version: "0.99.0",
    date: "2026-11-30",
    title: "Qualité continue",
    highlights: [
      {
        text: "Vous pouvez maintenant supprimer définitivement un plan de salle dont vous ne vous servez plus (sauf s'il a déjà servi à des réservations : archivez-le alors).",
        href: "/salle",
      },
      {
        text: "Une pastille sur « Automatisations » dans le menu indique combien de brouillons attendent votre validation.",
        href: "/automatisations/brouillons",
      },
      {
        text: "Les bons de commande reprennent le prix de l'offre de votre fournisseur, et un rapport quotidien manqué est envoyé dès que possible.",
      },
    ],
    fixes: [
      "Un transfert de stock daté avant un inventaire déjà validé est refusé, avec la première date possible.",
      "Les rapports et exports confidentiels téléchargés sont inscrits au journal des téléchargements.",
    ],
  },
  {
    version: "0.98.0",
    date: "2026-11-30",
    title: "Recommandations ALTAIR",
    highlights: [
      {
        text: "Nouvel onglet Recommandations dans Intelligence : ALTAIR relit vos achats, ventes, fiches techniques et objectifs et vous propose quoi faire (négocier une hausse, changer de fournisseur, revoir le prix d'un plat, vérifier un jour de ventes anormal), avec le gain estimé et le calcul. Fonctionne sans clé d'IA.",
        href: "/intelligence/recommandations",
      },
      {
        text: "Chaque recommandation indique ses hypothèses et son niveau de confiance : ce sont des estimations de gestion, pas des résultats comptables. Rien n'est appliqué sans vous.",
      },
      {
        text: "Une fois la clé ajoutée, l'assistant saura aussi répondre sur votre objectif du mois, la rentabilité de chaque plat et les économies possibles.",
        href: "/intelligence",
      },
    ],
  },
  {
    version: "0.97.0",
    date: "2026-11-30",
    title: "Prévisions et simulateur",
    highlights: [
      {
        text: "Nouvelle page Prévisions : le chiffre d'affaires attendu jour par jour, calculé sur le même jour de la semaine l'an dernier et relevé par les couverts déjà réservés, avec une fourchette basse et haute.",
        href: "/finance/previsions",
      },
      {
        text: "Le seuil de rentabilité du mois : le chiffre d'affaires à faire pour couvrir vos charges, et le jour où vous l'avez atteint (point mort).",
      },
      {
        text: "Un simulateur « et si » : changez vos prix, vos couverts, votre food cost, la masse salariale ou une charge, et voyez l'effet sur le résultat. Rien n'est enregistré, et ce n'est jamais un résultat comptable.",
      },
    ],
  },
  {
    version: "0.96.0",
    date: "2026-11-30",
    title: "Conformité plus automatique",
    highlights: [
      {
        text: "Les affiches « Prix des consommations » et « Allergènes » se remplissent toutes seules depuis vos fiches techniques, et se mettent à jour quand un prix ou un ingrédient change.",
        href: "/conformite/affichages",
      },
      {
        text: "Sur la page Conformité, ALTAIR propose le document déjà rangé qui correspond à chaque obligation : il ne reste qu'à confirmer.",
        href: "/conformite",
      },
      { text: "Les champs longs des affiches gardent leurs retours à la ligne à l'impression." },
    ],
  },
  {
    version: "0.95.0",
    date: "2026-11-30",
    title: "Lien temporaire pour le contrôleur",
    highlights: [
      {
        text: "Depuis le mode S.O.S. contrôle, créez un lien en lecture seule à donner au contrôleur : il voit les pièces de son organisme et télécharge le dossier, sans compte ALTAIR.",
        href: "/conformite/sos",
      },
      {
        text: "Le lien dure 1 heure, 4 heures, 24 heures ou 3 jours, et vous pouvez le révoquer à tout moment. Chaque consultation est comptée et inscrite au journal.",
      },
      {
        text: "Le contrôleur ne voit pas votre suivi interne (pièces manquantes, référentiel à valider) et le registre du personnel lui est transmis sans données sensibles.",
      },
    ],
  },
  {
    version: "0.94.0",
    date: "2026-11-30",
    title: "Affichages à imprimer",
    highlights: [
      {
        text: "Préparez les affiches pour vos salariés (inspection du travail, médecine du travail, horaires, consignes incendie, DUERP…) et pour vos clients (licence, prix, allergènes, médiation…), avec les informations déjà saisies dans ALTAIR.",
        href: "/conformite/affichages",
      },
      {
        text: "Imprimez une affiche ou toutes d'un coup, en A4 ou en A3. Un champ vide s'imprime « À compléter » : rien n'est inventé.",
      },
      {
        text: "Photographiez l'affiche une fois posée et faites-la valider par le responsable. Modèles à valider par un professionnel ; ALTAIR ne reproduit aucun modèle officiel.",
      },
    ],
  },
  {
    version: "0.93.0",
    date: "2026-11-30",
    title: "Document unique (DUERP)",
    highlights: [
      {
        text: "Rédigez votre document unique d'évaluation des risques par unité de travail (cuisine, plonge, salle, bar, réserve…) en partant d'un modèle restaurant à revoir ligne par ligne.",
        href: "/conformite/duerp",
      },
      {
        text: "Notez la gravité et la probabilité de chaque risque : ALTAIR calcule la priorité et suit les actions de prévention (responsable, échéance, état).",
      },
      {
        text: "Publiez une version datée et figée, téléchargeable en PDF. L'historique reste intact et la dernière version part dans le dossier S.O.S. de l'inspection du travail. Modèle à valider par un professionnel.",
      },
    ],
  },
  {
    version: "0.92.0",
    date: "2026-11-30",
    title: "Score de préparation et mode S.O.S. contrôle",
    highlights: [
      {
        text: "Un bouton « Un contrôleur est dans mon établissement » ouvre le mode S.O.S. : choisissez l'organisme (URSSAF, inspection du travail, DDPP, commission de sécurité…) et téléchargez en un clic un dossier ZIP avec sommaire, limité aux pièces qui le concernent.",
        href: "/conformite/sos",
      },
      {
        text: "Score de préparation administrative sur 100 avec code couleur (vert, orange, rouge, gris, bleu). Il n'est calculé que sur les obligations validées par un professionnel : aujourd'hui il affiche donc « non vérifiable ». Ce n'est pas une certification.",
        href: "/conformite",
      },
      { text: "Une obligation peut être marquée « en cours de traitement » en décrivant la démarche engagée." },
    ],
  },
  {
    version: "0.91.0",
    date: "2026-11-30",
    title: "Stocks et fiches : versions, code article, dates limites",
    highlights: [
      {
        text: "Quand vous changez une recette, choisissez la date à partir de laquelle elle s'applique : les ventes d'avant gardent l'ancienne composition dans le stock théorique et le menu engineering.",
        href: "/menus",
      },
      {
        text: "Ajoutez le code article de la caisse à une correspondance : un plat renommé en caisse reste relié à sa fiche.",
        href: "/menus/correspondances",
      },
      {
        text: "Notez la DLC ou la DDM et le numéro de lot à la réception d'une commande : ALTAIR vous prévient avant la date limite et liste les lots à écouler.",
        href: "/stocks/dates-limites",
      },
      {
        text: "Au choix, les alertes de stock bas et les quantités à commander peuvent suivre le stock théorique (ventes × fiches) au lieu du stock compté.",
        href: "/stocks/seuils",
      },
    ],
  },
  {
    version: "0.90.0",
    date: "2026-11-30",
    title: "Réputation : règles de réponse et analyse",
    highlights: [
      {
        text: "Un avis 1 étoile vous alerte tout de suite, un avis 2 étoiles est transmis au responsable de l'établissement.",
        href: "/reputation",
      },
      {
        text: "Choisissez le ton, la langue, la signature et les mots interdits de vos réponses : ALTAIR prépare un brouillon par note, que vous copiez vous-même. Rien n'est publié automatiquement.",
        href: "/reputation/reponses",
      },
      {
        text: "Suivez la courbe mensuelle de votre note et comparez vos établissements : moyenne, taux et délai de réponse.",
        href: "/reputation/analyse",
      },
    ],
  },
  {
    version: "0.89.0",
    date: "2026-11-30",
    title: "Rapport journalier de fermeture",
    highlights: [
      {
        text: "Un rapport de fermeture rassemble la journée sur une page : ventes, stock, HACCP, tâches, pointage, avis, documents et brouillons en attente, comparés à la veille, à l'an dernier et à l'objectif.",
        href: "/rapports/fermeture",
      },
      {
        text: "Chaque chiffre absent est signalé « Donnée manquante » au lieu d'un zéro, et chaque section n'apparaît qu'aux rôles qui ont le droit de la voir.",
      },
      {
        text: "Recevez-le chaque matin pour la veille, avec le PDF joint, depuis les rapports programmés.",
        href: "/rapports",
      },
    ],
  },
  {
    version: "0.88.0",
    date: "2026-11-30",
    title: "Automatisations qui préparent",
    highlights: [
      {
        text: "Les automatisations peuvent maintenant préparer un bon de commande quand un produit passe sous son seuil, une demande d'avoir après un écart de livraison ou une demande d'intervention. Vous validez avant que quoi que ce soit soit créé.",
        href: "/automatisations/brouillons",
      },
      {
        text: "Nouvelles alertes : masse salariale ou coût matière trop élevés, écart de stock, retard ou oubli de pointage, heures au-delà du planning.",
        href: "/automatisations",
      },
      {
        text: "Les rapports programmés peuvent partir chaque jour à l'heure choisie, avec un nom, le PDF joint et une notification dans ALTAIR.",
        href: "/rapports",
      },
    ],
  },
  {
    version: "0.87.0",
    date: "2026-11-30",
    title: "Coffre documentaire et RGPD",
    highlights: [
      {
        text: "Vos documents gardent leur historique : remplacer un fichier conserve l'ancienne version. Les doublons exacts sont signalés et une date de préavis peut déclencher une alerte.",
        href: "/documents",
      },
      {
        text: "Les documents confidentiels sont réservés aux bons rôles et chaque téléchargement est enregistré. Exportez tout le coffre en un fichier ZIP.",
      },
      {
        text: "Nouvel espace RGPD : registre des demandes, export des données d'un salarié ou d'un client, modèles de registre et de mentions à faire valider.",
        href: "/conformite/rgpd",
      },
    ],
  },
  {
    version: "0.86.0",
    date: "2026-11-30",
    title: "Conformité : un point de départ honnête",
    highlights: [
      {
        text: "Nouvelle page Conformité : les obligations de votre établissement, chacune « non vérifiable » tant que vous n'avez pas déposé le justificatif. Rien n'est présenté comme obligatoire sans validation par un professionnel.",
        href: "/conformite",
      },
      {
        text: "Suivi des titres de travail, des visites médicales et des DPAE à partir des dates que vous saisissez, avec une alerte quand une date est dépassée.",
        href: "/conformite/rh",
      },
    ],
    fixes: [
      "Les titres de travail et les visites médicales ne sont plus visibles des responsables et chefs : seuls la direction et le comptable les voient.",
    ],
  },
  {
    version: "0.85.0",
    date: "2026-11-29",
    title: "Des achats plus rentables",
    highlights: [
      {
        text: "Un seul seuil de hausse de prix, que vous réglez (par défaut : plus de 5 % sur 3 mois), avec l'impact estimé de chaque hausse sur une année.",
        href: "/achats/reglages",
      },
      {
        text: "Comparez les offres de vos fournisseurs au kilo, au litre ou à l'unité et voyez l'économie possible.",
        href: "/achats/comparatif",
      },
      {
        text: "À la réception, ALTAIR compare commandé, reçu et facturé et vous propose la demande d'avoir. Transférez du stock d'un établissement à l'autre.",
        href: "/stocks/transferts",
      },
    ],
  },
  {
    version: "0.84.0",
    date: "2026-11-29",
    title: "Stock théorique et menu engineering",
    highlights: [
      {
        text: "Reliez les produits vendus à vos fiches techniques : ALTAIR calcule ce qui aurait dû sortir du stock et le compare à vos inventaires, écarts valorisés en euros.",
        href: "/menus/correspondances",
      },
      {
        text: "Menu engineering : chaque plat est classé selon sa popularité et sa marge (étoiles, chevaux de labour, énigmes, poids morts).",
        href: "/menus/engineering",
      },
      {
        text: "Rotation du stock et alerte de surstock, avec le nombre de jours de couverture de chaque produit.",
        href: "/stocks/rotation",
      },
    ],
    fixes: [
      "La masse salariale d'un établissement d'un seul salarié reste affichée aux rôles finance, comme vous l'avez choisi.",
    ],
  },
  {
    version: "0.83.0",
    date: "2026-11-29",
    title: "Des ventes détaillées : heures, services, produits",
    highlights: [
      {
        text: "Nouveau modèle d'import des ventes (ALTAIR v2) : heure, service, produit, quantité, serveur, table, canal, remises, offerts, numéro de ticket et paiements. L'ancien format reste accepté.",
        href: "/ventes",
      },
      {
        text: "Le résultat montre le chiffre d'affaires par famille, catégorie, service, heure, canal et serveur, les 20 meilleurs produits, les remises et les offerts.",
        href: "/finance/resultat",
      },
      {
        text: "Réglez vos familles (cuisine, boissons…) et vos horaires de service dans Ventes › Réglages.",
        href: "/ventes/reglages",
      },
    ],
  },
  {
    version: "0.82.0",
    date: "2026-11-29",
    title: "Votre masse salariale estimée",
    highlights: [
      {
        text: "ALTAIR estime le coût de votre équipe à partir des heures réelles (pointages, shifts validés ou planning publié) et des contrats, charges patronales comprises.",
        href: "/finance/masse-salariale",
      },
      {
        text: "Saisissez le taux de charges de chaque établissement (à faire confirmer par votre expert-comptable) : la masse salariale entre alors dans le résultat estimé, sans doublon avec une charge de salaires déjà saisie.",
      },
      {
        text: "Une alerte vous prévient quand la masse salariale dépasse le pourcentage du chiffre d'affaires que vous avez fixé.",
        href: "/alertes",
      },
    ],
  },
  {
    version: "0.81.0",
    date: "2026-11-29",
    title: "Un résultat estimé plus juste",
    highlights: [
      {
        text: "Quand deux inventaires encadrent la période, le coût des marchandises vient de la variation de stock, plus seulement des factures. La méthode utilisée est toujours affichée.",
        href: "/finance/resultat",
      },
      {
        text: "Une charge saisie qui fait doublon avec une facture d'achat est mise de côté du résultat estimé (jamais supprimée) : vous choisissez « Garder » ou « Exclure ».",
        href: "/finance/charges",
      },
      {
        text: "Nouveaux chiffres : marge brute, TVA collectée par taux, nombre de tickets, ticket moyen, répartition par mode de paiement et comparaison avec il y a deux ans.",
      },
    ],
  },
  {
    version: "0.80.0",
    date: "2026-11-29",
    title: "Mise en route guidée de bout en bout",
    highlights: [
      {
        text: "La fiche de chaque établissement accepte le SIRET (vérifié), le code APE et la convention collective.",
        href: "/administration",
      },
      {
        text: "Vos charges fixes (loyer, assurance, abonnements) se saisissent une fois en mensuel, trimestriel ou annuel et sont réparties automatiquement dans le résultat estimé.",
        href: "/finance/charges",
      },
      {
        text: "« Bien démarrer » vous guide jusqu'au bout : logiciels à relier, charges, budget, rapport automatique, invitation d'un collaborateur. La page Connect se filtre par catégorie.",
        href: "/connect",
      },
      { text: "Quand un salarié quitte l'équipe, son accès ALTAIR et son code PIN sont retirés automatiquement." },
    ],
  },
  {
    version: "0.79.0",
    date: "2026-11-29",
    title: "Studio : vos visuels Instagram et Facebook",
    highlights: [
      {
        text: "Nouveau module Studio : menu du jour, plat à la une avec photo, événement ou bel avis client mis en image en quelques secondes, aux couleurs de votre restaurant, sans service payant.",
        href: "/studio",
      },
      {
        text: "Choisissez le format (Instagram carré, portrait, story ou publication Facebook), téléchargez l'image ou partagez-la directement depuis la tablette ; une légende avec hashtags est proposée et se copie en un geste.",
      },
      {
        text: "Charte graphique : vos couleurs, votre police, votre logo et votre compte Instagram s'appliquent à tous les visuels. Les plats de vos fiches techniques et vos avis 4-5 ★ se reprennent en un clic.",
        href: "/studio/charte",
      },
    ],
  },
  {
    version: "0.78.0",
    date: "2026-11-29",
    title: "Ouvert à tous les restaurants",
    highlights: [
      {
        text: "Un restaurant peut créer son compte ALTAIR depuis la page de connexion, confirmer son adresse e-mail et suivre la liste « Bien démarrer ».",
      },
      {
        text: "Un propriétaire peut supprimer un établissement (après avoir retapé son nom). Déconnecter Pennylane efface tout ce qui en avait été lu.",
      },
    ],
  },
  {
    version: "0.77.0",
    date: "2026-11-29",
    title: "L'assistant en sait plus",
    highlights: [
      {
        text: "L'assistant répond aussi sur vos stocks (produits à recommander), le planning de la semaine (heures, coût estimé) et vos achats (dépenses par fournisseur, commandes en retard), selon vos droits.",
        href: "/intelligence",
      },
    ],
  },
  {
    version: "0.76.0",
    date: "2026-11-29",
    title: "Plus solide et plus sûr",
    highlights: [
      {
        text: "Une relecture complète d'ALTAIR a corrigé 35 points de fiabilité et de sécurité : réservations qui ne dépassent plus la capacité, inventaires valorisés au bon prix, rapports programmés qui respectent les droits, e-mails jamais envoyés deux fois.",
      },
    ],
  },
  {
    version: "0.75.0",
    date: "2026-11-29",
    title: "Plus de saisie perdue",
    highlights: [
      {
        text: "Si un formulaire refuse l'enregistrement (une date ou un montant à corriger, par exemple), ce que vous avez tapé reste affiché : vous corrigez seulement le champ en erreur.",
      },
    ],
  },
  {
    version: "0.74.0",
    date: "2026-11-29",
    title: "Codes-barres",
    highlights: [
      {
        text: "Ajoutez le code-barres sur la fiche d'un produit. À l'inventaire, touchez « Scanner » : la caméra du téléphone lit le code (ou tapez les chiffres) et le produit s'affiche, prêt à être compté.",
        href: "/stocks/inventaires",
      },
      { text: "La recherche en haut de page retrouve aussi un produit par son code-barres." },
    ],
  },
  {
    version: "0.73.0",
    date: "2026-11-29",
    title: "Commander à nouveau",
    highlights: [
      {
        text: "Sur une commande passée, « Commander à nouveau » prépare un nouveau bon avec les mêmes produits et quantités, aux derniers prix connus. Vous vérifiez, ajustez et validez.",
        href: "/achats/commandes",
      },
    ],
  },
  {
    version: "0.72.0",
    date: "2026-11-29",
    title: "Photos sur les demandes d'avoir",
    highlights: [
      {
        text: "Joignez jusqu'à 4 photos à une demande d'avoir (produit abîmé, colis, étiquette) : au téléphone, l'appareil photo s'ouvre directement. Les photos apparaissent aussi sur le document imprimable pour le fournisseur.",
        href: "/achats/avoirs",
      },
    ],
  },
  {
    version: "0.71.0",
    date: "2026-11-29",
    title: "Recherche partout",
    highlights: [
      {
        text: "Un champ de recherche en haut de chaque page : tapez un nom, un produit ou un numéro de devis, ALTAIR cherche dans les clients, l'équipe, les fournisseurs, les produits, les fiches techniques, les réservations, les devis, les demandes et les documents.",
        href: "/recherche",
      },
    ],
  },
  {
    version: "0.70.0",
    date: "2026-11-29",
    title: "Nouveautés suivies sur votre compte",
    highlights: [
      {
        text: "La pastille « Nouveautés » se souvient de ce que vous avez déjà lu sur votre compte : lue sur l'ordinateur, elle ne réapparaît plus sur le téléphone.",
        href: "/nouveautes",
      },
    ],
  },
  {
    version: "0.69.0",
    date: "2026-11-29",
    title: "Exports Excel plus lisibles",
    highlights: [
      {
        text: "Dans les exports Excel (Rapports), les montants s'affichent en euros, les dates sont de vraies dates (tri par date possible) et chaque colonne a son filtre.",
        href: "/rapports",
      },
    ],
  },
  {
    version: "0.68.0",
    date: "2026-11-29",
    title: "Alerte SMIC sur les contrats",
    highlights: [
      {
        text: "Si le taux horaire d'un contrat en cours est sous le SMIC (12,31 € brut de l'heure), ALTAIR le signale dans les alertes et sur la fiche du salarié. À vérifier avec votre expert-comptable.",
        href: "/alertes",
      },
    ],
  },
  {
    version: "0.67.0",
    date: "2026-11-29",
    title: "Étiquettes sur les fiches clients",
    highlights: [
      {
        text: "Ajoutez vos propres étiquettes sur une fiche client (amateur de vin, entreprise, famille…). La liste des clients se filtre par étiquette.",
        href: "/clients",
      },
      {
        text: "Une campagne e-mail peut viser une étiquette : par exemple, inviter seulement les amateurs de vin à une soirée dégustation.",
        href: "/marketing/nouvelle",
      },
    ],
  },
  {
    version: "0.66.0",
    date: "2026-11-29",
    title: "E-mails renvoyés automatiquement",
    highlights: [
      {
        text: "Si Gmail refuse un e-mail pour un moment, ALTAIR le renvoie tout seul plus tard (5 essais sur environ 5 heures). Un e-mail resté en échec se renvoie d'un clic dans Équipe › E-mails.",
        href: "/equipe/emails",
      },
    ],
  },
  {
    version: "0.65.0",
    date: "2026-11-29",
    title: "Préparer la paie du mois",
    highlights: [
      {
        text: "Dans Pointeuse › Paie du mois : les heures de chacun, les heures sup par tranche (+10 %, +20 %, +50 %), les repas et les absences, prêts à envoyer au cabinet de paie en un fichier.",
        href: "/pointeuse/paie",
      },
    ],
  },
  {
    version: "0.64.0",
    date: "2026-11-29",
    title: "Double authentification obligatoire",
    highlights: [
      {
        text: "Dans Administration, vous pouvez rendre la double authentification obligatoire pour la direction et le comptable. Activez-la d'abord sur votre compte (Mon profil). La liste des membres montre qui l'a déjà.",
        href: "/administration",
      },
    ],
  },
  {
    version: "0.63.0",
    date: "2026-11-29",
    title: "Pointer avec son téléphone",
    highlights: [
      {
        text: "La borne peut afficher un QR code : vos salariés le scannent avec leur téléphone et pointent sans code PIN. Le code change toutes les 30 secondes, il faut donc être sur place. À activer dans Pointeuse › Codes PIN.",
        href: "/pointeuse/codes",
      },
    ],
  },
  {
    version: "0.62.0",
    date: "2026-11-29",
    title: "Budget mensuel",
    highlights: [
      {
        text: "Dans Finance › Budget, fixez vos objectifs du mois (chiffre d'affaires, couverts, charges, food cost, labor cost). ALTAIR vous montre où vous en êtes, même en cours de mois. L'accueil affiche le pourcentage atteint.",
        href: "/finance/budget",
      },
    ],
  },
  {
    version: "0.61.0",
    date: "2026-11-29",
    title: "Comparer avec l'an dernier",
    highlights: [
      {
        text: "Sur le centre de commande, chaque chiffre montre la même période l'an dernier et l'évolution, en vert quand c'est bon signe. S'il n'y a pas de données l'an dernier, c'est écrit clairement.",
        href: "/",
      },
    ],
  },
  {
    version: "0.60.0",
    date: "2026-11-29",
    title: "Demandes de groupe en ligne",
    highlights: [
      {
        text: "Vos clients peuvent demander un repas de groupe, une privatisation ou un séminaire depuis votre page de réservation en ligne. La demande arrive dans Commercial, prête à être rappelée. Cochez l'option dans Réservations › Horaires.",
        href: "/commercial",
      },
    ],
  },
  {
    version: "0.59.0",
    date: "2026-11-29",
    title: "Vos clients réservent en ligne",
    highlights: [
      {
        text: "Dans Réservations › Horaires, activez la réservation en ligne : vous obtenez un lien et un QR code à mettre sur votre site ou Google. Le client ne voit que les créneaux libres ; vous confirmez sa demande, ou elle est confirmée toute seule si vous le choisissez.",
        href: "/reservations/horaires",
      },
    ],
  },
  {
    version: "0.58.0",
    date: "2026-11-29",
    title: "Messages : prévenu par e-mail",
    highlights: [
      {
        text: "Un message d'équipe non lu depuis 30 minutes vous est signalé par e-mail, entre 7 h et 22 h, sans son contenu. Vous pouvez couper ces e-mails en bas de la page Messages.",
        href: "/messages",
      },
    ],
  },
  {
    version: "0.57.0",
    date: "2026-11-29",
    title: "Mot de passe oublié",
    highlights: [
      {
        text: "Sur la page de connexion, « Mot de passe oublié ? » envoie un lien pour choisir un nouveau mot de passe. Vous pouvez aussi donner ce lien à un membre depuis Administration › Membres.",
        href: "/administration",
      },
    ],
  },
  {
    version: "0.56.0",
    date: "2026-11-29",
    title: "Inviter votre gérant ou votre comptable",
    highlights: [
      {
        text: "Dans Administration, invitez un gérant, un comptable ou un chef en choisissant son rôle et ses établissements. Il reçoit un lien pour choisir son mot de passe. Vous pouvez changer ses droits ou retirer son accès à tout moment.",
        href: "/administration",
      },
    ],
  },
  {
    version: "0.55.0",
    date: "2026-11-29",
    title: "Centre de commande : tout au même endroit",
    highlights: [
      {
        text: "L'accueil affiche maintenant votre solde bancaire, les factures fournisseurs à payer, les réservations du jour et la note de vos avis clients. Touchez une tuile pour ouvrir le module.",
        href: "/",
      },
    ],
    fixes: [
      "Les mentions « prévu en phase 7 / 8 » et « source non connectée » ont disparu de l'accueil : ces modules sont en service.",
    ],
  },
  {
    version: "0.54.0",
    date: "2026-11-29",
    title: "Rapports : comparaison avec l'an dernier",
    highlights: [
      {
        text: "Le rapport de gestion compare maintenant vos ventes, charges et ratios avec la même période de l'année dernière (colonne N-1), en plus de la période précédente.",
        href: "/rapports",
      },
    ],
  },
  {
    version: "0.53.0",
    date: "2026-11-29",
    title: "Maintenance : combien coûte chaque équipement",
    highlights: [
      {
        text: "Le registre de maintenance montre ce que chaque équipement vous a coûté en interventions sur 12 mois. Indiquez son prix d'achat : si les réparations dépassent la moitié de ce prix, ALTAIR vous suggère de comparer avec un appareil neuf.",
        href: "/maintenance",
      },
    ],
  },
  {
    version: "0.52.0",
    date: "2026-11-29",
    title: "Nettoyage : heure limite",
    highlights: [
      {
        text: "Chaque poste du plan de nettoyage peut avoir une heure « à faire avant ». Passé l'heure, il apparaît en retard pour l'équipe et vous êtes alerté.",
        href: "/haccp/nettoyage/plan",
      },
    ],
  },
  {
    version: "0.51.0",
    date: "2026-11-29",
    title: "Annuler un import de ventes",
    highlights: [
      {
        text: "Un fichier de ventes importé par erreur (mauvais jour, mauvais établissement) s'annule maintenant depuis l'historique, avec un motif. Vous pouvez ensuite réimporter le bon fichier.",
        href: "/ventes",
      },
    ],
  },
  {
    version: "0.50.0",
    date: "2026-11-29",
    title: "Créneaux et tables libres",
    highlights: [
      {
        text: "En prenant une réservation, chaque heure indique s'il reste vraiment une table libre pour ce nombre de personnes, ou s'il faudra rapprocher des tables.",
        href: "/reservations",
      },
    ],
  },
  {
    version: "0.49.0",
    date: "2026-11-29",
    title: "Quand un client reste plus longtemps",
    highlights: [
      {
        text: "Pendant le service, ALTAIR vous prévient quand des clients sont encore à une table alors que la réservation suivante arrive, et vous propose une table libre pour les installer.",
        href: "/reservations/service",
      },
    ],
  },
  {
    version: "0.48.0",
    date: "2026-11-29",
    title: "Désabonnement en un clic",
    highlights: [
      {
        text: "Vos campagnes e-mail portent maintenant le bouton « Se désabonner » de Gmail ou d'Apple Mail : un client peut se retirer en un clic, et vos e-mails ont moins de chances de finir en indésirables.",
        href: "/marketing",
      },
    ],
  },
  {
    version: "0.47.0",
    date: "2026-11-29",
    title: "Être prévenu d'une annulation, d'un groupe ou d'un devis signé",
    highlights: [
      {
        text: "Les automatisations peuvent vous prévenir dès qu'une réservation du jour ou du lendemain est annulée, qu'un groupe de 8 personnes ou plus réserve, ou qu'un client accepte un devis.",
        href: "/automatisations",
      },
    ],
  },
  {
    version: "0.46.0",
    date: "2026-11-29",
    title: "Ce dont parlent vos clients",
    highlights: [
      {
        text: "La page Réputation montre les sujets qui reviennent dans vos avis (service, attente, plats, prix…) et lesquels sont le plus critiqués. Un clic affiche les avis concernés.",
        href: "/reputation",
      },
      { text: "La réponse préparée à un avis négatif reprend les points soulevés par le client." },
    ],
  },
  {
    version: "0.45.0",
    date: "2026-11-29",
    title: "Exports en fichier Excel",
    highlights: [
      {
        text: "Chaque export des rapports existe maintenant en vrai fichier Excel : les montants sont des nombres, vous pouvez faire vos totaux et graphiques tout de suite.",
        href: "/rapports",
      },
    ],
  },
  {
    version: "0.44.0",
    date: "2026-11-29",
    title: "Rappel des réservations la veille",
    highlights: [
      {
        text: "Activez le rappel par e-mail la veille : vos clients confirmés reçoivent un mot la veille et peuvent prévenir s'ils ne viennent pas. Moins de tables vides.",
        href: "/reservations/horaires",
      },
    ],
  },
  {
    version: "0.43.0",
    date: "2026-11-29",
    title: "Fiches clients en double",
    highlights: [
      {
        text: "Un même client enregistré deux fois ? La fiche affiche les doublons possibles et les fusionne en un clic : réservations, devis et allergies sont regroupés.",
        href: "/clients",
      },
    ],
  },
  {
    version: "0.42.0",
    date: "2026-11-29",
    title: "Check-lists à l'heure, commercial en colonnes",
    highlights: [
      {
        text: "Donnez une heure limite à une check-list (ex. ouverture avant 10 h 30) : passé l'heure, elle apparaît « En retard » et remonte dans les alertes.",
        href: "/haccp/checklists",
      },
      {
        text: "Vos demandes commerciales en colonnes, de la nouvelle demande au devis signé.",
        href: "/commercial?vue=colonnes",
      },
      {
        text: "Dans une simulation d'investissement, reprenez en un clic le chiffre d'affaires et le résultat estimé des 12 derniers mois d'un établissement.",
        href: "/investissements/nouveau",
      },
    ],
  },
  {
    version: "0.41.0",
    date: "2026-11-29",
    title: "Entraide et ambassadeurs",
    highlights: [
      {
        text: "L'Entraide : posez une question, partagez une astuce, discutez de l'organisation. Toute l'équipe peut répondre, et la direction est prévenue pour que personne ne reste sans réponse.",
        href: "/idees/entraide",
      },
      {
        text: "Quand une réponse vous a aidé, marquez-la « C'est la solution » : elle remonte en vert et son auteur est remercié.",
      },
      {
        text: "Une bonne idée née d'un échange devient une idée de la boîte à idées en un clic, avec le lien vers la discussion.",
      },
      {
        text: "La page Contributeurs dit merci à celles et ceux qui font avancer ALTAIR : points pour les idées, les voix reçues et les réponses utiles.",
        href: "/idees/contributeurs",
      },
      {
        text: "Direction : nommez des ambassadeurs. Ils peuvent épingler les sujets utiles, fermer un échange, masquer une réponse et choisir la solution.",
      },
    ],
  },
  {
    version: "0.40.0",
    date: "2026-11-29",
    title: "Réputation",
    highlights: [
      {
        text: "Vos avis Google, Tripadvisor ou TheFork au même endroit : note moyenne, tendance sur 90 jours, répartition par étoiles.",
        href: "/reputation",
      },
      {
        text: "Un avis négatif sans réponse remonte dans les alertes. ALTAIR prépare une réponse au prénom du client : relisez, copiez, publiez.",
      },
      { text: "Importez vos avis d'un coup depuis un fichier, ou ajoutez-les en quelques secondes." },
      { text: "Imprimez le QR code « Laissez-nous un avis » pour la salle ou l'addition.", href: "/reputation/lien" },
    ],
  },
  {
    version: "0.39.0",
    date: "2026-11-29",
    title: "Feuille de route et Testeurs ALTAIR",
    highlights: [
      {
        text: "La feuille de route : ce qui est prévu, ce qui se construit et ce qui vient d'arriver dans ALTAIR, à partir de vos idées. Votez pour faire monter ce qui compte pour vous.",
        href: "/idees/feuille-de-route",
      },
      {
        text: "Devenez Testeur ALTAIR : dès qu'une idée passe « En cours », vous êtes prévenu et pouvez l'essayer et donner votre avis avant tout le monde. Vous arrêtez quand vous voulez.",
        href: "/idees/feuille-de-route",
      },
      {
        text: "De temps en temps, une petite question en bas d'écran : « Cela vous a fait gagner du temps ? ». Oui, non, et un mot si vous voulez. Une fois par partie et par version, jamais plus d'une fois par jour, et « Ne plus me poser de question » coupe tout.",
      },
      {
        text: "Direction : les réponses par partie (anonymes) et la liste des testeurs sont sur la page « À trier ».",
        href: "/idees/gestion",
      },
    ],
  },
  {
    version: "0.38.0",
    date: "2026-11-29",
    title: "Automatisations",
    highlights: [
      {
        text: "Créez des règles simples : SI un produit passe sous le minimum, une température est hors plage ou une relance est due, ALORS ALTAIR prévient les bonnes personnes.",
        href: "/automatisations",
      },
      {
        text: "Le message arrive dans la cloche, et par e-mail si vous le souhaitez. Chacun ne reçoit que ce qu'il a le droit de voir, une seule fois par jour, jamais la nuit.",
      },
      { text: "« Voir ce qu'elle signalerait » montre ce qu'une règle enverrait maintenant, avant de compter dessus." },
      {
        text: "Un bouton d'arrêt d'urgence coupe toutes les automatisations d'un coup ; elles repartent quand vous le décidez.",
      },
    ],
  },
  {
    version: "0.37.0",
    date: "2026-11-29",
    title: "Investissements",
    highlights: [
      {
        text: "Simulez un rachat, des travaux ou une ouverture : prix, apport, emprunt et EBE de l'affaire. La mensualité et la capacité à rembourser se calculent pendant que vous tapez.",
        href: "/investissements/nouveau",
      },
      {
        text: "ALTAIR vous dit si l'affaire couvre ses échéances, avec quelle marge, et ce qui se passe si l'EBE baisse de 10 ou 20 % ou si le taux monte d'un point.",
      },
      {
        text: "Tableau d'amortissement, coût total du crédit, prix rapporté à l'EBE et montant que vous pourriez emprunter : de quoi préparer le rendez-vous avec la banque.",
      },
      {
        text: "Créez des variantes (autre prix, autre apport, autre durée) pour les comparer côte à côte.",
        href: "/investissements",
      },
    ],
  },
  {
    version: "0.36.0",
    date: "2026-11-29",
    title: "Commercial",
    highlights: [
      {
        text: "Notez chaque demande de groupe, de privatisation ou de séminaire dès le premier appel : date, nombre de personnes, budget, contact.",
        href: "/commercial/nouveau",
      },
      {
        text: "Fixez la prochaine relance : ALTAIR vous montre ce qu'il faut rappeler aujourd'hui et ce qui est en retard.",
        href: "/commercial?f=a_relancer",
      },
      {
        text: "Le devis se crée depuis la demande, déjà rempli. Quand le client l'accepte, la demande passe en « Gagné » toute seule.",
      },
      {
        text: "Vous voyez les devis en attente, ce que vous avez signé sur l'année et votre taux de transformation.",
        href: "/commercial",
      },
    ],
  },
  {
    version: "0.35.0",
    date: "2026-11-29",
    title: "Boîte à idées",
    highlights: [
      {
        text: "« Une idée ? Un souci ? » en haut de chaque écran : proposez une amélioration, signalez un problème ou posez une question en trente secondes. La page où vous étiez, votre rôle et la version d'ALTAIR sont joints tout seuls ; une capture est possible.",
        href: "/idees/nouvelle",
      },
      {
        text: "Votez pour les idées des autres et commentez-les. Pendant la saisie, ALTAIR vous montre les idées qui ressemblent à la vôtre pour soutenir plutôt que doublonner.",
        href: "/idees",
      },
      {
        text: "Chaque idée affiche son statut (reçue, à l'étude, prévue, en cours, livrée, pas pour l'instant) avec un mot de la direction. Vous êtes prévenu dans la cloche, et par e-mail si la boîte d'envoi est configurée, à chaque étape.",
        href: "/notifications",
      },
      {
        text: "Les idées livrées apparaissent ici, avec le nom de la personne qui les a proposées. Un problème signalé reste visible seulement par vous et la direction.",
      },
      {
        text: "Direction : une file « À trier » avec l'engagement d'une réponse sous 7 jours (rappel dans les alertes au-delà), réponse officielle, changement de statut et regroupement des doublons avec leurs voix.",
        href: "/idees/gestion",
      },
    ],
  },
  {
    version: "0.34.0",
    date: "2026-11-29",
    title: "Pointeuse",
    highlights: [
      {
        text: "Posez une tablette dans le restaurant : chacun touche son nom, choisit Arrivée, Pause ou Départ, et tape son code personnel.",
        href: "/pointeuse/borne",
      },
      {
        text: "Vous voyez en direct qui est là, les retards, les départs oubliés et l'écart avec le planning, puis les heures de la semaine.",
        href: "/pointeuse",
      },
      {
        text: "Sans réseau, la tablette garde les pointages et les envoie au retour ; vous les validez d'un clic. Un oubli se corrige avec un motif, tout reste tracé.",
      },
      {
        text: "Un bouton reporte les heures pointées dans le planning, pour le calcul des heures réelles et du coût de l'équipe.",
      },
      {
        text: "Les codes se créent dans « Codes PIN » : personne ne peut les relire, on peut seulement les remplacer.",
        href: "/pointeuse/codes",
      },
    ],
  },
  {
    version: "0.33.0",
    date: "2026-11-28",
    title: "Assistant",
    highlights: [
      {
        text: "Posez vos questions en français : « Comment s'est passé le mois dernier ? », « Quelles alertes aujourd'hui ? », « Combien de couverts ce soir ? ». L'assistant répond à partir des chiffres d'ALTAIR et cite ses sources.",
        href: "/intelligence",
      },
      {
        text: "Il ne voit que ce que vous pouvez déjà voir et ne modifie jamais rien. Un chiffre qu'ALTAIR n'a pas reste « Donnée manquante ».",
      },
      {
        text: "La direction l'active avec une clé Anthropic et choisit un plafond de dépense par mois.",
        href: "/intelligence/reglages",
      },
    ],
  },
  {
    version: "0.32.0",
    date: "2026-11-28",
    title: "Campagnes e-mail",
    highlights: [
      {
        text: "Écrivez à vos clients qui ont donné leur accord : tous, les VIP, les habitués, ceux qui ne sont pas venus depuis 90 jours, les nouveaux ou ceux dont l'anniversaire approche.",
        href: "/marketing",
      },
      {
        text: "Le prénom du client s'insère tout seul ; vous relisez l'aperçu et vous envoyez un test à vous-même avant l'envoi réel.",
      },
      {
        text: "Chaque e-mail contient un lien de désabonnement : la fiche du client est mise à jour toute seule. Vous voyez ensuite combien de destinataires ont réservé dans les 30 jours.",
      },
    ],
  },
  {
    version: "0.31.0",
    date: "2026-11-28",
    title: "Rapports",
    highlights: [
      {
        text: "Le rapport de gestion d'une période en un clic : ventes, résultat estimé, trésorerie, devis et échéances, comparés à la période précédente. À consulter à l'écran ou en PDF.",
        href: "/rapports",
      },
      {
        text: "Exports pour Excel ou votre comptable : ventes, factures d'achat, opérations bancaires et devis de la période (montants avec virgule, prêts à ouvrir).",
        href: "/rapports",
      },
      {
        text: "Envoi automatique par e-mail : chaque lundi pour la semaine écoulée ou le 1er du mois pour le mois écoulé, à vous et à votre comptable.",
      },
    ],
  },
  {
    version: "0.30.0",
    date: "2026-11-28",
    title: "Documents et échéances",
    highlights: [
      {
        text: "Rangez vos assurances, bail, licences, contrôles (extincteurs, électricité, gaz, hotte), contrats et papiers de la société : photo prise au téléphone ou PDF.",
        href: "/documents",
      },
      {
        text: "Indiquez l'échéance : ALTAIR vous prévient dans les alertes avant qu'elle n'arrive (60 jours pour une assurance, 30 pour un contrôle, réglable), puis en rouge si elle est dépassée.",
        href: "/alertes",
      },
      {
        text: "« Renouveler » enregistre la nouvelle échéance et le nouveau document ; l'ancienne version reste dans l'historique.",
      },
    ],
  },
  {
    version: "0.29.0",
    date: "2026-11-28",
    title: "Devis pour vos événements",
    highlights: [
      {
        text: "Préparez un devis de privatisation, repas de groupe, séminaire ou traiteur en quelques minutes, même sur téléphone : lignes en prix TTC, la TVA 10 % / 20 % se calcule toute seule, avec le prix par personne et l'acompte.",
        href: "/devis/nouveau",
      },
      {
        text: "Envoyez-le par e-mail depuis votre boîte Gmail, ou copiez le lien pour l'envoyer par SMS ou WhatsApp. Le client le lit, télécharge le PDF et clique « Accepter » : vous êtes prévenu par e-mail.",
        href: "/devis",
      },
      {
        text: "Suivi : envoyé, ouvert par le client, accepté (en ligne ou à la main), refusé, expiré ; montant en attente de réponse et acomptes à recevoir en haut de la liste.",
      },
      {
        text: "Depuis un devis accepté, réservez la date en une touche ; depuis une fiche client, créez un devis prérempli.",
      },
    ],
  },
  {
    version: "0.28.0",
    date: "2026-11-28",
    title: "Pennylane en lecture seule",
    highlights: [
      {
        text: "Connectez Pennylane avec un jeton « Lecture seule » créé dans Pennylane (Paramètres › Connectivité › Développeurs). ALTAIR lit, n'écrit jamais : Pennylane reste votre comptabilité officielle.",
        href: "/banque/pennylane",
      },
      {
        text: "Vos factures fournisseurs Pennylane sont comparées à celles d'ALTAIR : absentes d'ALTAIR, payées dans Pennylane mais encore « à payer » ici (marquées payées en une touche), montant différent, ou oubliées dans Pennylane.",
      },
      {
        text: "Le reste à payer aux fournisseurs et le reste à encaisser des clients selon Pennylane s'affichent à côté de votre trésorerie, avec la date de la dernière lecture.",
      },
      {
        text: "Le jeton est chiffré et ne s'affiche plus jamais. Un bouton le supprime, avec ou sans la copie des pièces lues.",
      },
    ],
  },
  {
    version: "0.27.0",
    date: "2026-11-28",
    title: "Banque et trésorerie",
    highlights: [
      {
        text: "Trésorerie : le solde de vos comptes et la courbe du solde prévu sur 7, 30, 90 jours ou un an, avec le point le plus bas et une alerte si vous passez sous votre seuil.",
        href: "/banque",
      },
      {
        text: "Importez le relevé téléchargé depuis votre banque en ligne (CSV ou OFX). Une opération déjà importée n'est jamais ajoutée deux fois.",
        href: "/banque/import",
      },
      {
        text: "Les opérations se classent toutes seules (remise carte, URSSAF, loyer, EDF…) grâce à des règles que vous pouvez compléter ; les autres se classent en une touche.",
        href: "/banque/operations",
      },
      {
        text: "Un paiement fournisseur est rapproché de sa facture : la facture passe « payée » et sort de la prévision. Un chèque ou des espèces se marquent payés à la main.",
      },
      {
        text: "Flux prévus : loyer, salaires, URSSAF, TVA, emprunt… une fois, chaque semaine, chaque mois ou chaque trimestre. ALTAIR ne se connecte pas à votre banque : vos identifiants bancaires restent chez vous.",
        href: "/banque/previsions",
      },
    ],
  },
  {
    version: "0.26.0",
    date: "2026-11-28",
    title: "Service en direct et fiches clients",
    highlights: [
      {
        text: "Service en direct : votre plan de salle avec la couleur de chaque table (libre, attendue, en retard, occupée, réservée plus tard). Touchez une table pour voir le client, ses allergies et sa demande, puis « Arrivée », « Partie » ou « Non venue ».",
        href: "/reservations/service",
      },
      {
        text: "Client sans réservation : touchez une table libre, choisissez le nombre de couverts, « Installer ». Si la table est réservée plus tard, ALTAIR vous dit jusqu'à quelle heure elle est libre.",
      },
      { text: "Changer de table en deux touches, et placer les réservations du jour qui n'ont pas encore de table." },
      {
        text: "Fiches clients : chaque réservation avec téléphone ou e-mail crée ou complète la fiche. Visites, non-venues, table habituelle, allergies, préférences, anniversaire, VIP et historique, avec recherche et filtres.",
        href: "/clients",
      },
      {
        text: "Consentements e-mail et SMS enregistrés avec leur date et leur origine, export Excel des clients, et effacement des données d'un client qui le demande (RGPD).",
      },
    ],
  },
  {
    version: "0.25.0",
    date: "2026-11-28",
    title: "Réservations",
    highlights: [
      {
        text: "Agenda des réservations au jour et à la semaine : pour chaque service, le nombre de réservations et de couverts, le statut et la table. Boutons « Arrivée », « Partie » et « Non venue » au doigt pendant le service.",
        href: "/reservations",
      },
      {
        text: "Nouvelle réservation en quelques touches : couverts, bandeau de dates, service, créneau avec les places restantes, puis la table proposée sur votre plan de salle. Une table ne peut jamais être réservée deux fois au même moment.",
        href: "/reservations/nouvelle",
      },
      {
        text: "Horaires et capacité : services (midi, soir…) par jour, créneaux de 15, 30 ou 60 minutes, couverts acceptés par créneau et par service, durée d'une table, fermetures exceptionnelles et capacités différentes certains jours.",
        href: "/reservations/horaires",
      },
      {
        text: "Provenance de chaque réservation (téléphone, site, TheFork, OpenTable, Digichef…), demande du client et note interne. Le client est retrouvé par son téléphone ou son e-mail.",
      },
      {
        text: "E-mails au client depuis la boîte Gmail d'ALTAIR : confirmation, modification et annulation, seulement quand vous cochez la case.",
      },
    ],
  },
  {
    version: "0.24.0",
    date: "2026-11-28",
    title: "Plan de salle modifiable",
    highlights: [
      {
        text: "Plan de salle : créez vos salles (salle, terrasse, étage…) avec leurs dimensions, puis placez vos tables rondes, carrées ou rectangulaires. Le numéro de table est libre (12, T4, Bar 2…) et le nombre de couverts se règle avec − / +.",
        href: "/salle",
      },
      {
        text: "Dessinez la structure : murs, bar, portes, fenêtres, piliers, plantes, zones de couleur (terrasse, fumeur…) et textes. Tout se déplace au doigt ou à la souris, s'agrandit et se tourne.",
      },
      {
        text: "Annuler / rétablir, zoom, duplication d'une table ou d'une salle entière. ALTAIR signale les numéros en double et les tables qui se chevauchent avant l'enregistrement.",
      },
      { text: "Le plan servira à l'étape suivante pour attribuer les tables aux réservations." },
    ],
  },
  {
    version: "0.23.0",
    date: "2026-11-28",
    title: "Tâches du jour, maintenance et compte Cuisine",
    highlights: [
      {
        text: "Compte « Cuisine : HACCP seulement » : sur la fiche du salarié (Équipe), choisissez ce type d'accès. Le cuisinier installe ALTAIR en icône sur son téléphone et ne voit que l'HACCP, les tâches du jour et « Signaler une panne ».",
      },
      {
        text: "Tâches : prévoyez les tâches récurrentes (tous les jours, certains jours, une fois par mois) avec une heure limite. L'équipe coche « Fait » sur téléphone ; les retards apparaissent dans les Alertes.",
        href: "/taches",
      },
      {
        text: "Maintenance : registre des équipements (marque, n° de série, garantie, société d'entretien), pannes signalées avec photo, réparations et entretiens avec leur coût et la prochaine échéance.",
        href: "/maintenance",
      },
      {
        text: "Nouveaux types d'équipement : four, piano, lave-vaisselle, hotte, machine à café, machine à glaçons, climatisation, sécurité.",
        href: "/haccp/equipements",
      },
    ],
  },
  {
    version: "0.22.0",
    date: "2026-11-28",
    title: "HACCP : traçabilité, températures produit et dossier PDF",
    highlights: [
      {
        text: "Traçabilité : photographiez l'étiquette avec le téléphone, ajoutez le lot, la DLC et les allergènes à la réception, à l'ouverture ou à l'utilisation. La recherche par lot ou produit retrouve tout en cas de rappel.",
        href: "/haccp/tracabilite",
      },
      {
        text: "Températures produit : démarrez un refroidissement ou une remise en température, ALTAIR chronomètre et vérifie la règle (moins de 10 °C en 2 h, 63 °C en 1 h). Contrôles à cœur chaud et froid en une mesure.",
        href: "/haccp/temperatures-produit",
      },
      {
        text: "Dossier HACCP : un PDF avec tous les enregistrements d'une période, prêt pour un contrôle sanitaire.",
        href: "/haccp/dossier",
      },
      {
        text: "La page HACCP et les Alertes signalent les refroidissements à terminer et les températures produit non conformes.",
        href: "/haccp",
      },
    ],
  },
  {
    version: "0.21.0",
    date: "2026-11-28",
    title: "HACCP : nettoyage, check-lists et huiles de friture",
    highlights: [
      {
        text: "Plan de nettoyage : créez un plan type en un clic (cuisine, plonge, salle, sanitaires) puis adaptez les postes, la fréquence et le produit. Sur téléphone, l'équipe coche ce qui est nettoyé.",
        href: "/haccp/nettoyage",
      },
      {
        text: "Check-lists d'ouverture et de fermeture prêtes à l'emploi, modifiables. Trois gros boutons par point : Oui, Non, Non évalué. Un « Non » demande ce qui a été fait.",
        href: "/haccp/checklists",
      },
      {
        text: "Huiles de friture : ajoutez vos friteuses dans Équipements (type « Friteuse »), puis notez contrôles, filtrages et changements d'huile. Au-delà de 25 % de composés polaires ou 180 °C, ALTAIR demande l'action corrective.",
        href: "/haccp/huiles",
      },
      {
        text: "La page HACCP et les Alertes montrent ce qui reste à faire aujourd'hui : relevés, check-lists, nettoyage.",
        href: "/haccp",
      },
    ],
  },
  {
    version: "0.20.0",
    date: "2026-11-28",
    title: "HACCP : relevés de température et contrôles à réception",
    highlights: [
      {
        text: "Nouveau menu HACCP. Ajoutez d'abord vos frigos, chambres froides et congélateurs : ALTAIR propose la bonne plage de température pour chacun (0 à 4 °C, −18 °C…), modifiable.",
        href: "/haccp/equipements",
      },
      {
        text: "Sur téléphone, « Faire les relevés » affiche tous vos équipements : le cuisinier tape la température, l'heure et son nom sont enregistrés tout seuls. Hors plage, ALTAIR demande ce qui a été fait (porte refermée, produits déplacés…).",
        href: "/haccp/releves",
      },
      {
        text: "« Contrôler une livraison » : température du camion et des produits, DLC, lot, emballage. Les seuils réglementaires sont appliqués (viande hachée 2 °C, surgelés −18 °C…) et une livraison non conforme est acceptée avec réserves ou refusée.",
        href: "/haccp/receptions/nouvelle",
      },
      {
        text: "La page HACCP montre les relevés du jour faits et à faire, les non-conformités de la semaine et un code couleur : vert, orange ou rouge selon l'ancienneté du dernier enregistrement. Historique et export CSV pour un contrôle sanitaire.",
        href: "/haccp",
      },
      {
        text: "Vos salariés avec un accès « Employé » ont un onglet HACCP pour faire les relevés et contrôles depuis leur téléphone.",
      },
    ],
    fixes: ["L'envoi d'e-mails par Gmail est marqué comme vérifié dans État des intégrations."],
  },
  {
    version: "0.19.0",
    date: "2026-11-28",
    title: "E-mails et signature électronique",
    highlights: [
      {
        text: "Reliez votre boîte Gmail dans Équipe › E-mails et signature : collez le mot de passe d'application Google, ALTAIR s'envoie un e-mail de test.",
        href: "/equipe/emails",
      },
      {
        text: "Vos salariés reçoivent par e-mail leur lien d'accès, leurs horaires à chaque publication du planning (et « Planning modifié » si vous republiez), et votre réponse à leurs demandes d'absence. Vous recevez chaque demande.",
      },
      {
        text: "Faites signer contrats, avenants et courriers à distance : « Envoyer pour signature » sur la fiche. Le salarié lit le document, reçoit un code par e-mail et signe, sur son téléphone ou depuis son espace.",
      },
      {
        text: "Le document signé porte un certificat de signature (date, heure, adresse IP, empreinte). Il est rangé sur la fiche du salarié et envoyé à vous deux.",
      },
    ],
  },
  {
    version: "0.18.0",
    date: "2026-11-28",
    title: "Vos modèles de documents, remplis automatiquement",
    highlights: [
      {
        text: "Les contrats suivent maintenant vos modèles : CDI 35 h, 39 h ou 42 h avec les missions du poste (salle, cuisine, polyvalent), et contrat d'extra. Votre société et le salarié sont remplis tout seuls depuis la fiche.",
        href: "/equipe",
      },
      { text: "Attestation de travail qui s'adapte : période d'essai en cours, essai terminé ou salarié parti." },
      {
        text: "Avenants : changement d'heures et de salaire, ou changement d'intitulé de poste, selon ce que vous avez modifié.",
      },
      {
        text: "Nouveaux courriers sur la fiche (onglet Documents) : avertissement pour retard ou vol, fin ou renouvellement de la période d'essai, demande d'acompte. Le salarié peut aussi faire sa demande d'acompte depuis son profil.",
      },
      {
        text: "À compléter une fois dans Équipe › Mentions employeur : civilité du gérant, ville du RCS et numéro URSSAF.",
        href: "/equipe/employeur",
      },
    ],
    fixes: ["Les signatures en bas des PDF ne se chevauchent plus."],
  },
  {
    version: "0.17.0",
    date: "2026-11-28",
    title: "Espace salarié et messagerie",
    highlights: [
      {
        text: "Sur la fiche d'un salarié, « Ouvrir l'accès salarié » crée son compte et donne un lien à lui transmettre : il y choisit son mot de passe. Il ne voit que son espace, jamais les chiffres ni les autres fiches.",
        href: "/equipe",
      },
      {
        text: "Dans son espace, sur téléphone : ses shifts de la semaine (repos, « Shift validé »), le planning de l'équipe en vue Jour ou Semaine dès que vous l'avez publié, et l'annuaire de ses collègues.",
        href: "/moi",
      },
      {
        text: "Son profil : contrat en cours, identité, coordonnées qu'il met à jour lui-même, attestation employeur à télécharger, bulletins de paie et documents que vous déposez sur sa fiche (onglet Documents).",
      },
      {
        text: "Demandes d'absence : le salarié demande un congé depuis son profil ; vous l'acceptez dans Équipe › Demandes d'absence et l'absence se pose toute seule au planning.",
      },
      {
        text: "Messages : conversations à deux ou en groupe avec toute l'équipe, avec le nombre de messages non lus dans le menu.",
        href: "/messages",
      },
    ],
  },
  {
    version: "0.16.0",
    date: "2026-11-28",
    title: "Contrats et attestations en PDF",
    highlights: [
      {
        text: "Renseignez une fois les mentions de l'employeur (représentant, SIRET, code APE, URSSAF, caisses, médecine du travail) dans « Mentions employeur ».",
        href: "/equipe/employeur",
      },
      {
        text: "Sur chaque fiche salarié, onglet « Documents » : le contrat de travail (CDI, CDD, extra, saisonnier), chaque avenant, l'attestation employeur et, après le départ, le certificat de travail sont générés automatiquement en PDF, à voir ou télécharger.",
      },
      {
        text: "S'il manque une information (adresse, date de naissance, salaire…), ALTAIR la liste au lieu de produire un document incomplet.",
      },
      {
        text: "Faites relire une fois ces modèles par votre expert-comptable. L'attestation pour France Travail reste celle transmise par la DSN de votre cabinet.",
      },
    ],
  },
  {
    version: "0.15.0",
    date: "2026-11-28",
    title: "Heures réelles et budget",
    highlights: [
      {
        text: "Validez chaque shift passé avec les heures réelles (arrivée, départ, pause), les repas pris sur place, ou « n'est pas venu(e) ». Un ✓ apparaît sur le planning. Une journée entière se valide aussi en un clic, telle que prévue.",
        href: "/planning",
      },
      {
        text: "Nouvel onglet « Heures et budget » : chiffre d'affaires HT de vos ventes importées, heures, productivité (CA par heure travaillée) et coût brut en % du CA, jour par jour et sur la semaine.",
      },
      { text: "Saisissez le CA prévu et les heures prévues de la semaine pour comparer le prévu au réel." },
      {
        text: "Le coût affiché est une estimation de gestion (heures × taux du contrat, hors charges) : la paie reste celle de votre cabinet.",
      },
    ],
  },
  {
    version: "0.14.0",
    date: "2026-11-28",
    title: "Planning de l'équipe",
    highlights: [
      {
        text: "Nouveau planning : la semaine par équipe (Cuisine, Salle…), un clic sur + pour ajouter un shift avec ses horaires, sa pause et son étiquette (Matin, Fermeture…). Les services qui finissent après minuit sont gérés.",
        href: "/planning",
      },
      {
        text: "Repos hebdomadaire, congé payé, maladie, évènement familial… se posent sur une journée, une demi-journée ou une période entière.",
      },
      {
        text: "Pour chaque salarié : heures planifiées face aux heures du contrat, et en haut le total de la semaine et le coût brut estimé (hors charges).",
      },
      {
        text: "Alertes de la convention HCR : plus de 48 h dans la semaine, journée trop longue, moins de 11 h de repos entre deux journées, moins de 2 jours de repos, shift posé sur un congé.",
      },
      {
        text: "Dupliquer la semaine précédente en un clic (les congés et les salariés partis sont respectés), puis publier. Le planning indique s'il a été modifié depuis sa publication.",
      },
      { text: "Vue Jour : qui travaille aujourd'hui, sur une frise de 6 h à 2 h du matin." },
    ],
  },
  {
    version: "0.13.0",
    date: "2026-11-28",
    title: "Équipe : fiches salariés et contrats",
    highlights: [
      {
        text: "Nouvelle page Équipe : la fiche de chaque salarié (identité, coordonnées, santé, contact d'urgence), classée par équipe (Cuisine, Salle…), avec recherche et filtres par contrat. Le matricule est attribué automatiquement.",
        href: "/equipe",
      },
      {
        text: "Contrats CDI, CDD, extra, saisonnier, apprentissage… selon la convention HCR (niveau, échelon, statut, durée, taux horaire ou salaire, repas). Un avenant reprend le contrat en cours : vous ne changez que ce qui bouge, et l'historique garde chaque version.",
      },
      {
        text: "Le numéro de sécurité sociale et l'IBAN sont vérifiés à la saisie et chiffrés. Ils restent masqués, sauf pour la direction et le comptable, et chaque affichage en clair est tracé.",
      },
      {
        text: "Registre unique du personnel téléchargeable en un clic (Excel), une ligne par embauche, salariés sortis compris.",
      },
      {
        text: "Prochaines étapes : le planning, puis les heures réelles, les contrats et attestations générés, l'espace salarié et la signature par e-mail.",
      },
    ],
  },
  {
    version: "0.12.0",
    date: "2026-11-28",
    title: "Tarifs fournisseurs, valorisation et alertes",
    highlights: [
      {
        text: "Importez la mercuriale d'un fournisseur (Excel .xlsx ou CSV) depuis sa fiche : ALTAIR reconnaît vos produits par référence ou par nom, montre l'ancien et le nouveau prix, et signale en rouge toute hausse de plus de 20 % avant que vous n'appliquiez les prix.",
        href: "/fournisseurs",
      },
      {
        text: "Vos fiches techniques sont recalculées au prix du jour dès qu'une mercuriale plus récente que la dernière facture est appliquée.",
      },
      {
        text: "Choisissez comment valoriser votre stock : dernier prix d'achat, coût moyen pondéré (CUMP) ou premier entré, premier sorti (FIFO). La valeur du stock et des prochains inventaires suit ce choix.",
        href: "/stocks/inventaires",
      },
      {
        text: "Nouvelle page Alertes : hausses de prix, ruptures et stocks bas, commandes en retard, demandes d'avoir sans réponse depuis 7 jours, fiches sous leur marge objectif ou au coût incomplet. Le nombre d'alertes apparaît aussi sur l'accueil.",
        href: "/alertes",
      },
    ],
  },
  {
    version: "0.11.0",
    date: "2026-11-28",
    title: "Recettes complètes",
    highlights: [
      {
        text: "Préparations de base (fond, sauce, pâte…) utilisables comme ingrédient dans d'autres fiches, à la portion ou au poids/volume si vous indiquez leur rendement. Leur coût et leurs allergènes suivent automatiquement.",
        href: "/menus",
      },
      {
        text: "Les 14 allergènes réglementaires et les traces : à cocher sur chaque fiche produit, repris tout seuls dans les recettes, avec les ajouts de la cuisine.",
      },
      {
        text: "Étapes de fabrication numérotées et fiche de fabrication imprimable, recalculée pour le nombre de portions à produire (quantités en g, kg, cl ou L).",
      },
      {
        text: "Part de chaque ingrédient dans le coût, marge brute minimum par fiche (70 % par défaut) et prix de vente conseillé, applicable d'un clic.",
      },
      { text: "Dupliquer une fiche pour créer une variante en quelques secondes." },
    ],
  },
  {
    version: "0.10.0",
    date: "2026-11-28",
    title: "ALTAIR au téléphone",
    highlights: [
      {
        text: "ALTAIR s'installe sur l'écran d'accueil de l'iPhone, gratuitement et sans App Store : dans Safari, touchez Partager puis « Sur l'écran d'accueil ». Les étapes sont aussi sur votre profil.",
        href: "/profil",
      },
      { text: "Barre de raccourcis en bas de l'écran du téléphone : Accueil, Stock, Inventaire, Commandes et Menu." },
      {
        text: "Inventaire au doigt : grands boutons − / +, comptage en colis et au détail, stock théorique et écart affichés, filtres par catégorie, recherche, regroupement par famille ou zone de stockage, progression.",
        href: "/stocks/inventaires",
      },
      {
        text: "Une saisie d'inventaire non enregistrée est retrouvée sur le même appareil (onglet fermé, batterie vide). Les commandes en retard sont signalées avant de compter.",
      },
      {
        text: "Commande et réception confortables au téléphone : chaque produit devient une carte avec − / +, et le total, le minimum et l'heure limite restent visibles en bas.",
        href: "/achats/commandes",
      },
      {
        text: "Pertes et demandes d'avoir adaptées au téléphone, avec les mêmes boutons − / +.",
        href: "/stocks/pertes",
      },
    ],
  },
  {
    version: "0.9.0",
    date: "2026-11-28",
    title: "Demandes d'avoir",
    highlights: [
      {
        text: "Demandes d'avoir aux fournisseurs : produit manquant, abîmé, non conforme, date trop courte, erreur de prix ou de quantité.",
        href: "/achats/avoirs",
      },
      {
        text: "Depuis une livraison réceptionnée, ALTAIR propose directement les écarts (produits manquants, prix plus élevé que commandé). Aussi possible depuis une facture ou à la main.",
      },
      {
        text: "Option « retirer du stock / renvoyer au fournisseur » pour la marchandise abîmée : elle sort du stock, et y revient si la demande est annulée.",
      },
      {
        text: "Document imprimable et e-mail prérempli à envoyer depuis votre messagerie (rien n'est envoyé automatiquement).",
      },
      {
        text: "Suivi : à envoyer, envoyée, avoir reçu, refusée. En saisissant l'avoir du fournisseur, la demande est soldée et l'écart avec le montant demandé s'affiche.",
      },
      { text: "Montant total en attente de remboursement et demandes sans réponse depuis plus de 7 jours signalées." },
    ],
  },
  {
    version: "0.8.0",
    date: "2026-11-28",
    title: "Commandes fournisseurs et réceptions",
    highlights: [
      {
        text: "Bons de commande : ALTAIR propose les quantités à commander d'après le stock minimum et la cible, en colis si le produit a un conditionnement.",
        href: "/achats/commandes",
      },
      {
        text: "Conditions de chaque fournisseur : minimum de commande, heure limite, délai de livraison et frais de port (fixes, en pourcentage ou par paliers), calculés en direct dans la commande.",
        href: "/fournisseurs",
      },
      {
        text: "Bon de commande imprimable ou en PDF, et e-mail prérempli à envoyer depuis votre messagerie (ALTAIR n'envoie rien tout seul).",
      },
      {
        text: "Réception de la livraison : quantités et prix réellement livrés, numéro de bon de livraison, écarts surlignés. Le stock se met à jour dès la réception.",
      },
      { text: "Commandes en retard signalées en rouge, et facture préremplie à partir de la réception." },
      { text: "Page « Nouveautés » : chaque mise à jour du site y apparaît automatiquement.", href: "/nouveautes" },
    ],
  },
  {
    version: "0.7.0",
    date: "2026-11-28",
    title: "Produits, stock en continu et pertes",
    highlights: [
      {
        text: "Stock en continu : dernier inventaire + achats − pertes, avec alertes de rupture et de stock sous le minimum, filtres et export Excel.",
        href: "/stocks",
      },
      {
        text: "Fiche produit sans attendre une facture : famille, zone de stockage, conditionnement, fournisseur habituel et prix catalogue.",
      },
      { text: "Seuils de stock (minimum et cible) modifiables en masse.", href: "/stocks/seuils" },
      {
        text: "Déclaration des pertes avec motif (péremption, casse, repas du personnel…), valorisées au dernier prix.",
        href: "/stocks/pertes",
      },
    ],
  },
  {
    version: "0.6.0",
    date: "2026-11-28",
    title: "Inventaires et fiches techniques",
    highlights: [
      {
        text: "Inventaires physiques par établissement, valorisés au dernier prix d'achat et figés une fois validés.",
        href: "/stocks/inventaires",
      },
      { text: "Consommation réelle entre deux inventaires, par catégorie." },
      {
        text: "Fiches techniques : coût par portion, food cost (alerte à partir de 32 %), coefficient et marge.",
        href: "/menus",
      },
    ],
  },
  {
    version: "0.5.0",
    date: "2026-11-28",
    title: "Achats et fournisseurs",
    highlights: [
      { text: "Fiches fournisseurs avec délai de paiement et historique des pièces.", href: "/fournisseurs" },
      { text: "Saisie des factures et avoirs ligne par ligne, avec contrôle du total TTC.", href: "/achats" },
      { text: "Historique des prix d'achat et alerte de hausse.", href: "/achats/prix" },
    ],
  },
  {
    version: "0.4.0",
    date: "2026-11-28",
    title: "Sécurité du compte",
    highlights: [
      { text: "Page « Mon profil » : mot de passe, sessions ouvertes.", href: "/profil" },
      { text: "Double authentification par application et codes de secours." },
    ],
  },
  {
    version: "0.3.1",
    date: "2026-11-28",
    title: "Mise en ligne",
    highlights: [{ text: "ALTAIR est accessible sur altair.klencio.fr, avec mise à jour automatique." }],
  },
  {
    version: "0.1.0",
    date: "2026-11-27",
    title: "Fondations",
    highlights: [
      { text: "Centre de commande, résultat estimé, import des ventes, saisie des charges." },
      { text: "Organisation, sociétés et établissements, rôles et journal d'audit.", href: "/administration" },
    ],
  },
] as const satisfies readonly ReleaseNote[];

export const CURRENT_RELEASE: ReleaseNote = RELEASES[0];

export function formatReleaseDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}

/** Un palier regroupe les versions d'une même dizaine (ex. 0.240 à 0.249). */
export type ReleaseTier = {
  /** Clé stable, ex. « 0.24 ». */
  key: string;
  /** Libellé affiché, ex. « Versions 0.240 à 0.249 ». */
  label: string;
  releases: ReleaseNote[];
  /** Dates AAAA-MM-JJ de la plus ancienne et de la plus récente version du palier. */
  from: string;
  to: string;
};

/** Paliers affichés par page sur la page « Nouveautés » (demande du porteur, 07/12/2026). */
export const RELEASE_TIERS_PER_PAGE = 10;

/**
 * Regroupe les notes (déjà triées de la plus récente à la plus ancienne) par palier
 * de dix versions mineures : 0.250–0.259, 0.240–0.249, … L'ordre est conservé.
 */
export function groupReleasesByTier(releases: readonly ReleaseNote[]): ReleaseTier[] {
  const tiers: ReleaseTier[] = [];
  for (const r of releases) {
    const [major = "0", minor = "0"] = r.version.split(".");
    const start = Math.floor(Number(minor) / 10) * 10;
    const key = `${major}.${start / 10}`;
    let tier = tiers[tiers.length - 1];
    if (!tier || tier.key !== key) {
      tier = {
        key,
        label: `Versions ${major}.${start} à ${major}.${start + 9}`,
        releases: [],
        from: r.date,
        to: r.date,
      };
      tiers.push(tier);
    }
    tier.releases.push(r);
    if (r.date < tier.from) tier.from = r.date;
    if (r.date > tier.to) tier.to = r.date;
  }
  return tiers;
}

/** Découpe les paliers en pages ; la page demandée est ramenée entre 1 et le nombre de pages. */
export function paginateReleaseTiers(
  tiers: readonly ReleaseTier[],
  requested: unknown,
  perPage = RELEASE_TIERS_PER_PAGE,
) {
  const pages = Math.max(1, Math.ceil(tiers.length / perPage));
  const n = typeof requested === "string" ? Number.parseInt(requested, 10) : NaN;
  const page = Math.min(pages, Math.max(1, Number.isFinite(n) ? n : 1));
  return { page, pages, tiers: tiers.slice((page - 1) * perPage, page * perPage) };
}
