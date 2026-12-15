# Profils métier et parcours

Conditions réelles prises en compte : rush du midi et du soir, une main (l'autre porte une assiette, un carton, une poêle), gants ou mains mouillées, interruptions toutes les 30 secondes, cuisine très éclairée ou réserve sombre, téléphone personnel, tablette partagée fixée au mur, ordinateur du bureau le matin.

Légende ALTAÏR aujourd'hui : ● bien couvert · ◐ partiel · ○ absent ou difficile. « Vérifié » = vu dans l'application locale ; sinon déduit du code ou des audits précédents.

## 1. Les 22 profils

| Profil | Besoin prioritaire | Doit voir tout de suite | Accès rapide | Inutile pour lui | Difficultés et erreurs probables (ALTAÏR aujourd'hui) | Simplification proposée |
|---|---|---|---|---|---|---|
| Propriétaire de groupe | Argent et risques légaux de tous ses restaurants | Bénéfice, alertes légales, restaurants en retard | Mon argent, À faire « Tous » | Détail des relevés | ◐ Tâches répétées par établissement (UX-28) ; restaurant à rechoisir par page (UX-10) | Accueil regroupé + sélecteur global |
| Gérant de 15 restaurants | Comparer et agir sur le restaurant qui dérape | Classement des restaurants (achats, HACCP, heures) | Comparer les établissements, Planning | Formulaires de saisie | ◐ /achats/etablissements existe mais 3 clics ; pas de vue « 15 restaurants » sur l'accueil | Pastilles par restaurant sur l'accueil, recherche Ctrl K |
| Directeur général | Tendance et décisions | CA, bénéfice, masse salariale % CA, N-1 | Mon argent | Opérations unitaires | ◐ 8 cartes au même poids (UX-30) | Hiérarchie : 2 chiffres en grand |
| Directeur d'exploitation | Conformité et exécution sur le terrain | Retards HACCP, plannings non publiés, réceptions en écart | HACCP, Planning, Contrôle des commandes | Paramètres | ◐ 3 logiques de navigation (UX-01) | Navigation unique |
| Directeur de restaurant | Faire tourner la journée | À faire du jour, présents, HACCP en retard | Planning, Pointeuse, HACCP | Finance détaillée | ● Accueil À faire (vérifié) ; ◐ alertes planning hors écran (UX-32) | Accueil selon l'heure (UX-35) |
| Directeur de salle | Équipe de salle et service | Qui est là, retards de pointage | Pointeuse Aujourd'hui, Planning jour | Achats, Finance | ◐ planning semaine au téléphone (2 jours visibles, UX-26) | Vue jour au téléphone |
| Manager | Gérer le rush | Absences, HACCP à valider | Pointeuse, HACCP | Rapports | ◐ cibles 32–40 px (UX-12) ; déconnexion à côté de l'avatar (UX-29) | Tailles tactiles, menu compte |
| Responsable administratif | Dossiers complets, échéances | Documents à signer, fin de mois | RH › À faire, Fin de mois | HACCP | ◐ « Mon compte » mêlé à la structure (UX-08) | Sommaire Administration |
| Responsable RH | Contrats, congés, conformité | Contrats à faire, CP à solder, alertes repos | Équipe, RH | Achats | ◐ Équipe au téléphone (UX-25) ; abréviations planning (UX-16) | Cartes, libellés en clair |
| Contrôleur de gestion | Écarts et ratios | Écarts factures, ratio matière, hausses de prix | Factures › Écarts, Ratio matière | Saisie terrain | ◐ filtres « Appliquer » (UX-23) ; pages très longues (UX-27) | Filtres immédiats, sommaires |
| Comptable | Pièces et cohérence avec Pennylane | Factures sans commande, à vérifier | Factures, Pennylane | Planning | ◐ Trésorerie/Pennylane en double (UX-07) | Une page par sujet |
| Responsable des achats | Commander juste, recevoir conforme | Commandes du jour, retards, hausses | Commander, Réceptions | RH | ● module Achats déjà reconçu (audit 14/12) ; ◐ « Menu » central ambigu (UX-02) | Barre homogène |
| Chef de cuisine | Produits, coûts, hygiène | Réceptions du jour, HACCP, ruptures | Réceptions, Inventaire, Recettes | Finance | ◐ tablette paysage en tailles souris (UX-13) | Tailles tactiles |
| Second de cuisine | Exécuter et tracer | Tâches HACCP, étiquettes DLC | Étiquettes, Relevés | Tout le reste | ● HACCP du jour (vérifié) | — |
| Commis de cuisine | Savoir quoi faire, tracer vite | Sa tâche suivante | Tablette HACCP | Menus de gestion | ● tablette sans PIN (règle du porteur) ; non vérifié dans cet audit | — |
| Plongeur | Valider un nettoyage | « C'est fait » | Tablette HACCP | Tout le reste | ● gros bouton « C'est fait » ; ◐ textes 11 px illisibles à 1 m (UX-11) | Texte ≥ 12 px, cibles 48 px |
| Serveur | Son planning, pointer | Son prochain shift | Mon planning, Pointer | Gestion | Non vérifié (application Mon planning hors parcours) | — |
| Barman | Idem + stock bar | Son planning | Mon planning | Gestion | Non vérifié | — |
| Salarié nouvellement embauché | Signer, comprendre ses accès | Documents à signer | Lien d'invitation | Tout le reste | Non vérifié (lien d'auto-inscription RH R-13 déjà livré) | — |
| Contrôleur d'hygiène | Lire les registres | Registres, actions correctives, PMS | Lien contrôleur lecture seule | Tout le reste | ● /haccp/controleur existe (audit HACCP) ; non revérifié ici | — |
| Inspecteur du travail | Plannings, heures, affichages | Registre du personnel, plannings, repos | Pack contrôle RH | Tout le reste | ◐ alertes repos peu visibles (UX-32) | Alertes visibles |
| Contrôleur URSSAF | DPAE, présence, contrats | Feuille de présence, DPAE | Pack contrôle URSSAF | Tout le reste | ● feuille de présence + pack contrôle (lots RH) ; non revérifié ici | — |

## 2. Parcours clés (clics, écrans, champs)
« M » = mesuré par script ou à la main sur l'application locale ; « E » = estimé d'après les écrans et le code. Temps estimés pour un utilisateur habitué, hors réflexion.

| Parcours | Profil | Aujourd'hui | Clics / écrans / champs | Après proposition | Gain |
|---|---|---|---|---|---|
| Valider le nettoyage en retard depuis l'accueil | Manager | Accueil → « Valider » → HACCP du jour → « C'est fait » | **M : 2 clics, 2 écrans, 0 champ**, ≈ 0,9 s de chargement | inchangé (déjà optimal) ; toast « Enregistré · Annuler » (UX-22) | confiance |
| Relever les températures (téléphone) | Chef | Barre « HACCP » → onglet Relevés (non visible sur l'écran HACCP du jour au téléphone : tuiles plus bas) → saisir → Enregistrer (bouton fixe) | E : 3–4 touches, 2 écrans, 1 champ par équipement | Barre HACCP avec « Relevés » (UX-02) : 2 touches | ≈ 2 s, 1 touche |
| Ouvrir la fiche d'un salarié (ordinateur) | RH | RH & Planning → Équipe → recherche → clic | E : 3 clics + frappe | Ctrl K « cam » → Entrée (UX-05) | ≈ 3–5 s |
| Ouvrir la fiche d'un salarié (téléphone) | Directeur | RH → Équipe → défiler 600 px → tableau coupé → nom | E : 3 touches + défilement | Équipe en cartes, recherche en haut (UX-25) | ≈ 3 s |
| Commander un produit (téléphone) | Chef | Achats → Commander → Ajouter → Panier → Envoyer | E : 5 touches, 3 écrans (audit Achats : déjà raccourci) | inchangé ; cibles 44 px (UX-12) | erreurs de touche |
| Changer de restaurant puis voir HACCP et Planning | Gérant multisite | choisir dans HACCP, puis rechoisir dans Planning (cookie mémorisé dans la plupart des cas) | E : 2 + 2 clics | sélecteur unique en haut (UX-10) : 2 clics une fois | ≈ 3 s par module |
| Voir les dépenses du mois dernier | Comptable | Finance → Mon argent → Du → Au → Appliquer | E : 5 clics, 2 champs date | pastille « Mois dernier » (UX-23) : 3 clics, 0 champ | ≈ 5 s, erreur de date évitée |
| Changer son mot de passe | Tous | Réglages → Administration (défiler) → Mon compte → 3 champs | E : 2 clics + défilement | Avatar → Mon compte (UX-08) | ≈ 5 s |
| Publier la semaine en voyant les alertes | Directeur | Planning → défiler pour lire les alertes → remonter → Publier | E : 1 clic + 2 défilements | alertes à côté de Publier (UX-32) | ≈ 5 s, conformité |
| Revenir à l'accueil | Tous | clic sur le logo (non signalé) | E : 1 clic, découverte incertaine | entrée « Accueil » (UX-04) | apprentissage |
| Se déconnecter volontairement | Tous | icône à côté de l'avatar | M : 1 clic | Avatar → Se déconnecter : 2 clics | −1 clic voulu, + aucune déconnexion involontaire |

Les parcours de module détaillés (réception en colis, inventaire, fin de mois, émargement, factures) ont été mesurés dans les audits HACCP, RH, Achats et Finance des 14 et 15/12 et ne sont pas repris.
