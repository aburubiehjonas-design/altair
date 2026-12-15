# Inventaire exhaustif des pages (v0.462)

Généré par le parcours automatique du 15/12/2026 (base fictive locale, compte propriétaire de démonstration, build de production). 430 fichiers `page.tsx` : **279 pages visibles** dans l'application connectée, **98 masquées** par les interrupteurs du porteur (`SIDES`, `src/lib/modules/packs.ts`) et **53 pages hors application** (site public, connexion, tablette, Mon planning, liens de signature…).

Légende : ✓ = ouverte et mesurée ; ⟳ = redirigée (cible indiquée) ; ○ = page à identifiant sans lien trouvé pendant le parcours (non vérifiée visuellement) ; ✗ = téléchargement de fichier (export) ; — = masquée ou hors périmètre connecté. Mesures complètes : [donnees/mesures-pages.csv](donnees/mesures-pages.csv).


## Application : accueil (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/` | ✓ | 1464 | 1300 | 1 / 12 (sur 27) | 41/115 |  |

## Application : achats (36)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/achats` | ⟳ /achats/accueil | 1255 | 1099 | 0 / 9 (sur 15) | 7/82 |  |
| `/achats/accueil` | ✓ | 1013 | 1099 | 0 / 9 (sur 15) | 7/82 |  |
| `/achats/appareils` | ✓ | 843 | 844 | 0 / 11 (sur 11) | 9/77 |  |
| `/achats/avoirs` | ✓ | 1022 | 1324 | 0 / 13 (sur 18) | 17/103 |  |
| `/achats/avoirs/[id]` | ✓ | 943 | 1299 | 1 / 24 (sur 24) | 21/102 |  |
| `/achats/avoirs/[id]/imprimer` | ○ |  |  |  |  |  |
| `/achats/avoirs/nouvelle` | ✓ | 950 | 1299 | 1 / 24 (sur 24) | 22/101 |  |
| `/achats/budgets` | ✓ | 915 | 1082 | 0 / 19 (sur 23) | 16/91 |  |
| `/achats/catalogue` | ✓ | 1085 | 942 | 0 / 12 (sur 19) | 15/96 | button-name |
| `/achats/commandes` | ✓ | 1057 | 905 | 0 / 11 (sur 21) | 11/94 |  |
| `/achats/commandes-groupees` | ✓ | 956 | 1105 | 3 / 15 (sur 15) | 13/86 |  |
| `/achats/commandes-groupees/[id]` | ○ |  |  |  |  |  |
| `/achats/commandes/[id]` | ✓ | 924 | 1537 | 1 / 14 (sur 22) | 16/99 |  |
| `/achats/commandes/[id]/bon` | ○ |  |  |  |  |  |
| `/achats/commandes/du-jour` | ⟳ /achats/catalogue | 1147 | 942 | 0 / 12 (sur 19) | 15/96 | button-name |
| `/achats/commandes/nouvelle` | ✓ | 735 | 844 | 1 / 14 (sur 14) | 15/81 |  |
| `/achats/commandes/recurrentes` | ✓ | 731 | 1537 | 1 / 14 (sur 22) | 17/100 |  |
| `/achats/commandes/recurrentes/[id]` | ○ |  |  |  |  |  |
| `/achats/comparatif` | ✓ | 802 | 1379 | 0 / 9 (sur 16) | 59/151 |  |
| `/achats/controle` | ✓ | 795 | 1699 | 0 / 19 (sur 24) | 34/115 |  |
| `/achats/demandes-de-prix/[[...rest]]` | ○ |  |  |  |  |  |
| `/achats/etablissements` | ✓ | 977 | 844 | 0 / 12 (sur 15) | 27/117 | scrollable-region-focusable |
| `/achats/factures/[id]` | ✓ | 932 | 1169 | 0 / 8 (sur 8) | 5/68 |  |
| `/achats/factures/nouvelle` | ✓ | 748 | 1169 | 0 / 8 (sur 8) | 6/68 |  |
| `/achats/mercuriales` | ✓ | 846 | 963 | 10 / 23 (sur 33) | 34/113 |  |
| `/achats/mercuriales/categories` | ✓ | 781 | 1160 | 1 / 25 (sur 25) | 24/85 |  |
| `/achats/mercuriales/deposer` | ⟳ /achats/mercuriales/importer | 970 | 911 | 4 / 15 (sur 15) | 16/84 |  |
| `/achats/mercuriales/importer` | ✓ | 814 | 911 | 4 / 15 (sur 15) | 16/84 |  |
| `/achats/mercuriales/photos` | ✓ | 804 | 844 | 2 / 11 (sur 11) | 11/72 |  |
| `/achats/prix` | ✓ | 828 | 844 | 1 / 10 (sur 10) | 25/95 |  |
| `/achats/prix/[itemId]` | ✓ | 933 | 872 | 1 / 9 (sur 14) | 11/85 |  |
| `/achats/prix/hausses` | ✓ | 802 | 872 | 1 / 9 (sur 14) | 12/86 |  |
| `/achats/prix/pennylane` | ✓ | 772 | 867 | 1 / 12 (sur 12) | 11/78 |  |
| `/achats/receptions` | ✓ | 791 | 844 | 0 / 11 (sur 15) | 8/84 |  |
| `/achats/reglages` | ✓ | 755 | 1944 | 0 / 20 (sur 20) | 29/119 |  |
| `/achats/tableau-de-bord` | ✓ | 824 | 2805 | 3 / 12 (sur 17) | 109/204 |  |

## Application : administration (7)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/administration` | ✓ | 776 | 6765 | 43 / 144 (sur 149) | 195/400 |  |
| `/administration/etablissements/[id]` | ✓ | 768 | 4319 | 2 / 40 (sur 45) | 53/167 |  |
| `/administration/etablissements/[id]/supprimer` | ✓ | 1108 | 2106 | 0 / 8 (sur 13) | 93/187 |  |
| `/administration/fermer` | ✓ | 691 | 844 | 0 / 8 (sur 13) | 6/75 |  |
| `/administration/journal` | ✓ | 850 | 5687 | 0 / 19 (sur 24) | 680/839 |  |
| `/administration/membres/[id]` | ✓ | 920 | 3335 | 74 / 82 (sur 87) | 68/214 |  |
| `/administration/societes/[id]/supprimer` | ✓ | 1082 | 2308 | 0 / 8 (sur 13) | 96/193 |  |

## Application : affichage (5)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/affichage` | ✓ | 955 | 1667 | 0 / 11 (sur 25) | 138/306 |  |
| `/affichage/[id]` | ✓ | 972 | 1404 | 1 / 20 (sur 29) | 29/167 |  |
| `/affichage/[id]/formats` | ○ |  |  |  |  |  |
| `/affichage/canva/[id]` | ○ |  |  |  |  |  |
| `/affichage/charte` | ✓ | 793 | 1404 | 1 / 20 (sur 29) | 30/167 |  |

## Application : aide (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/aide/applications` | ✓ | 706 | 2675 | 0 / 7 (sur 12) | 18/116 | link-in-text-block |

## Application : banque (9)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/banque` | ✓ | 852 | 3213 | 6 / 18 (sur 31) | 157/274 |  |
| `/banque/comptes` | ✓ | 817 | 3026 | 0 / 39 (sur 49) | 45/202 |  |
| `/banque/import` | ✓ | 918 | 1380 | 0 / 10 (sur 22) | 11/95 |  |
| `/banque/operations` | ✓ | 1126 | 13336 | 0 / 109 (sur 222) | 211/1547 |  |
| `/banque/operations/[id]` | ✓ | 942 | 1402 | 0 / 10 (sur 22) | 17/117 |  |
| `/banque/pennylane` | ✓ | 853 | 1505 | 2 / 13 (sur 21) | 65/149 |  |
| `/banque/previsions` | ✓ | 809 | 1581 | 0 / 17 (sur 28) | 27/144 |  |
| `/banque/releves` | ✓ | 881 | 2280 | 8 / 17 (sur 32) | 101/218 |  |
| `/banque/tresorerie` | ⟳ /banque | 1262 | 3213 | 6 / 18 (sur 31) | 157/274 |  |

## Application : calendrier-marketing (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/calendrier-marketing` | ✓ | 747 | 1697 | 4 / 28 (sur 33) | 30/150 |  |

## Application : clients (5)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/clients` | ✓ | 863 | 976 | 0 / 12 (sur 28) | 26/99 |  |
| `/clients/[id]` | ✓ | 916 | 2917 | 8 / 16 (sur 25) | 217/364 |  |
| `/clients/analyse` | ✓ | 966 | 2917 | 8 / 16 (sur 25) | 218/365 |  |
| `/clients/fidelite` | ✓ | 971 | 1490 | 2 / 14 (sur 24) | 14/92 |  |
| `/clients/nouveau` | ✓ | 736 | 1477 | 1 / 14 (sur 27) | 17/86 |  |

## Application : equipe (9)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/equipe` | ✓ | 799 | 1158 | 1 / 12 (sur 22) | 19/140 |  |
| `/equipe/[id]` | ✗ |  |  |  |  |  |
| `/equipe/conges` | ✓ | 808 | 1261 | 0 / 14 (sur 18) | 28/157 |  |
| `/equipe/conges/[id]` | ✗ |  |  |  |  |  |
| `/equipe/demandes` | ✓ | 702 | 844 | 0 / 10 (sur 14) | 8/72 |  |
| `/equipe/emails` | ✓ | 712 | 1532 | 0 / 13 (sur 17) | 19/98 |  |
| `/equipe/employeur` | ⟳ /administration/etablissements/50fa7d68-1955-48a7-b817-5a8b0866be61 | 939 | 4319 | 2 / 40 (sur 45) | 54/167 |  |
| `/equipe/importer` | ✓ | 673 | 895 | 0 / 13 (sur 17) | 12/82 |  |
| `/equipe/nouveau` | ✓ | 733 | 1457 | 2 / 21 (sur 25) | 25/123 |  |

## Application : facebook (6)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/facebook` | ✓ | 900 | 1345 | 1 / 14 (sur 27) | 23/113 |  |
| `/facebook/connexion` | ✓ | 785 | 1564 | 8 / 31 (sur 40) | 18/111 |  |
| `/facebook/page` | ✓ | 752 | 844 | 1 / 12 (sur 21) | 10/85 |  |
| `/facebook/photos` | ✓ | 781 | 1134 | 3 / 17 (sur 27) | 13/99 |  |
| `/facebook/programmer` | ✓ | 791 | 937 | 1 / 15 (sur 24) | 10/89 |  |
| `/facebook/statistiques` | ✓ | 786 | 1461 | 4 / 15 (sur 25) | 90/170 |  |

## Application : finance (17)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/finance` | ⟳ /banque/pennylane | 908 | 1505 | 2 / 13 (sur 21) | 65/149 |  |
| `/finance/a-payer` | ✓ | 752 | 927 | 1 / 12 (sur 16) | 10/87 |  |
| `/finance/abonnements` | ✓ | 872 | 1304 | 0 / 10 (sur 18) | 26/114 | scrollable-region-focusable |
| `/finance/benefice` | ✓ | 1448 | 5753 | 8 / 35 (sur 43) | 237/509 | scrollable-region-focusable |
| `/finance/budget` | ✓ | 956 | 1387 | 0 / 15 (sur 23) | 24/136 | scrollable-region-focusable |
| `/finance/categories-pennylane` | ✓ | 872 | 844 | 0 / 9 (sur 16) | 7/76 |  |
| `/finance/charges` | ✓ | 851 | 3503 | 0 / 22 (sur 26) | 128/289 |  |
| `/finance/clotures` | ✓ | 834 | 2589 | 0 / 32 (sur 39) | 35/198 |  |
| `/finance/commissions` | ✓ | 843 | 1907 | 0 / 23 (sur 29) | 26/119 |  |
| `/finance/comptable` | ✓ | 821 | 844 | 1 / 13 (sur 21) | 10/85 |  |
| `/finance/factures` | ✓ | 818 | 1038 | 1 / 18 (sur 26) | 19/93 |  |
| `/finance/masse-salariale` | ✓ | 1026 | 6221 | 8 / 36 (sur 44) | 250/602 | scrollable-region-focusable |
| `/finance/mon-argent` | ✓ | 1254 | 3805 | 9 / 41 (sur 49) | 357/802 | scrollable-region-focusable |
| `/finance/pre-bilan` | ✓ | 1218 | 4290 | 0 / 11 (sur 18) | 54/279 | scrollable-region-focusable |
| `/finance/previsions` | ✓ | 1017 | 4813 | 6 / 34 (sur 42) | 232/518 | scrollable-region-focusable |
| `/finance/resultat` | ✓ | 864 | 10222 | 20 / 33 (sur 42) | 531/853 | scrollable-region-focusable |
| `/finance/simulations` | ✓ | 1005 | 4837 | 18 / 44 (sur 52) | 397/523 |  |

## Application : fournisseurs (4)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/fournisseurs` | ✓ | 853 | 953 | 2 / 13 (sur 21) | 35/107 |  |
| `/fournisseurs/[id]` | ✓ | 924 | 4221 | 8 / 43 (sur 46) | 71/217 | scrollable-region-focusable |
| `/fournisseurs/[id]/tarifs` | ✓ | 950 | 1252 | 4 / 14 (sur 14) | 16/86 |  |
| `/fournisseurs/importer` | ✓ | 784 | 844 | 1 / 9 (sur 9) | 9/70 |  |

## Application : haccp (42)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/haccp` | ✓ | 1009 | 1893 | 0 / 7 (sur 36) | 30/171 |  |
| `/haccp/actions-correctives` | ✓ | 757 | 1096 | 0 / 9 (sur 22) | 10/90 |  |
| `/haccp/allergenes` | ✓ | 747 | 844 | 1 / 8 (sur 16) | 6/78 |  |
| `/haccp/appareils` | ✓ | 759 | 844 | 0 / 7 (sur 18) | 7/84 |  |
| `/haccp/checklists` | ✓ | 822 | 994 | 0 / 7 (sur 20) | 11/90 |  |
| `/haccp/checklists/[id]` | ✓ | 897 | 1416 | 4 / 11 (sur 34) | 5/101 |  |
| `/haccp/checklists/modeles` | ✓ | 781 | 1161 | 0 / 7 (sur 20) | 13/84 |  |
| `/haccp/checklists/resultats/[id]` | ○ |  |  |  |  |  |
| `/haccp/controleur` | ✓ | 832 | 1220 | 0 / 7 (sur 24) | 15/99 |  |
| `/haccp/decongelation` | ✓ | 881 | 943 | 0 / 7 (sur 20) | 7/86 |  |
| `/haccp/dossier` | ✓ | 862 | 977 | 0 / 7 (sur 19) | 12/87 |  |
| `/haccp/equipements` | ✓ | 831 | 1904 | 1 / 8 (sur 29) | 34/154 |  |
| `/haccp/etiquettes` | ✓ | 842 | 1209 | 0 / 7 (sur 24) | 7/115 | button-name |
| `/haccp/etiquettes/conservation` | ✓ | 803 | 1362 | 1 / 8 (sur 22) | 11/98 |  |
| `/haccp/heures` | ✓ | 803 | 1970 | 10 / 17 (sur 35) | 16/125 |  |
| `/haccp/historique` | ✓ | 845 | 1338 | 0 / 7 (sur 29) | 29/122 | scrollable-region-focusable |
| `/haccp/huiles` | ✓ | 846 | 1284 | 0 / 7 (sur 24) | 15/95 |  |
| `/haccp/laboratoire` | ✓ | 853 | 2252 | 0 / 9 (sur 32) | 26/120 |  |
| `/haccp/nettoyage` | ✓ | 845 | 2341 | 1 / 8 (sur 35) | 25/123 |  |
| `/haccp/nettoyage/plan` | ✓ | 1154 | 3521 | 0 / 43 (sur 99) | 66/209 |  |
| `/haccp/nuisibles` | ✓ | 885 | 2542 | 8 / 18 (sur 47) | 35/143 |  |
| `/haccp/parametres` | ✓ | 872 | 844 | 0 / 7 (sur 21) | 11/85 |  |
| `/haccp/personnel` | ✓ | 903 | 2445 | 2 / 9 (sur 28) | 36/163 |  |
| `/haccp/pms` | ✓ | 903 | 2788 | 8 / 15 (sur 53) | 72/435 |  |
| `/haccp/qualite` | ✓ | 835 | 844 | 1 / 8 (sur 18) | 6/84 |  |
| `/haccp/rappels` | ✓ | 847 | 1459 | 0 / 7 (sur 20) | 8/100 |  |
| `/haccp/receptions` | ✓ | 1304 | 905 | 0 / 7 (sur 23) | 10/89 |  |
| `/haccp/receptions/[id]` | ✓ | 931 | 1224 | 1 / 8 (sur 31) | 6/101 | label |
| `/haccp/receptions/nouvelle` | ✓ | 843 | 1224 | 1 / 8 (sur 31) | 7/102 | label |
| `/haccp/refroidissement` | ✓ | 906 | 1694 | 0 / 7 (sur 29) | 26/111 |  |
| `/haccp/refroidissement/[id]` | ✓ | 920 | 1615 | 0 / 7 (sur 27) | 19/103 |  |
| `/haccp/refroidissement/methodes` | ✓ | 933 | 1615 | 0 / 7 (sur 27) | 20/104 |  |
| `/haccp/registres` | ✓ | 1180 | 1762 | 0 / 7 (sur 39) | 6/101 |  |
| `/haccp/releves` | ✓ | 812 | 1540 | 0 / 7 (sur 38) | 18/111 |  |
| `/haccp/sondes` | ✓ | 883 | 2655 | 0 / 7 (sur 23) | 14/114 |  |
| `/haccp/suivi` | ✓ | 975 | 1320 | 6 / 13 (sur 23) | 85/197 |  |
| `/haccp/temperatures` | ✓ | 912 | 1221 | 1 / 8 (sur 23) | 37/137 |  |
| `/haccp/temperatures-produit` | ✓ | 884 | 1517 | 1 / 8 (sur 25) | 31/118 |  |
| `/haccp/thermometres` | ✓ | 895 | 1374 | 0 / 7 (sur 19) | 10/96 |  |
| `/haccp/tracabilite` | ✓ | 919 | 1277 | 3 / 10 (sur 31) | 15/108 |  |
| `/haccp/tracabilite/lot` | ✓ | 868 | 844 | 0 / 7 (sur 17) | 7/80 |  |
| `/haccp/visite-blanche` | ✓ | 1067 | 1948 | 0 / 7 (sur 23) | 25/124 | color-contrast |

## Application : idees (6)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/idees` | ⟳ / | 1404 | 1300 | 1 / 12 (sur 27) | 41/115 |  |
| `/idees/[id]` | ○ |  |  |  |  |  |
| `/idees/contributeurs` | ⟳ / | 1291 | 1300 | 1 / 12 (sur 27) | 41/115 |  |
| `/idees/feuille-de-route` | ⟳ / | 1390 | 1300 | 1 / 12 (sur 27) | 41/115 |  |
| `/idees/gestion` | ⟳ / | 1279 | 1300 | 1 / 12 (sur 27) | 41/115 |  |
| `/idees/nouvelle` | ⟳ / | 1330 | 1300 | 1 / 12 (sur 27) | 41/115 |  |

## Application : instagram (6)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/instagram` | ✓ | 1160 | 1329 | 1 / 14 (sur 27) | 23/112 |  |
| `/instagram/connexion` | ✓ | 1033 | 1564 | 8 / 31 (sur 40) | 18/111 |  |
| `/instagram/photos` | ✓ | 1022 | 1134 | 3 / 17 (sur 27) | 13/101 |  |
| `/instagram/profil` | ✓ | 938 | 844 | 1 / 12 (sur 21) | 10/83 |  |
| `/instagram/programmer` | ✓ | 958 | 937 | 1 / 15 (sur 24) | 10/89 |  |
| `/instagram/statistiques` | ✓ | 993 | 1768 | 6 / 17 (sur 27) | 130/212 |  |

## Application : ma-carte (3)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/ma-carte` | ✓ | 975 | 1243 | 0 / 10 (sur 16) | 10/86 |  |
| `/ma-carte/[id]` | ○ |  |  |  |  |  |
| `/ma-carte/canva/[id]` | ○ |  |  |  |  |  |

## Application : marketing (4)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/marketing` | ✓ | 931 | 844 | 0 / 7 (sur 16) | 8/77 |  |
| `/marketing/[id]` | ✓ | 978 | 1980 | 8 / 18 (sur 28) | 25/113 |  |
| `/marketing/[id]/modifier` | ○ |  |  |  |  |  |
| `/marketing/nouvelle` | ✓ | 890 | 1980 | 8 / 18 (sur 28) | 26/114 |  |

## Application : menus (8)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/menus` | ✓ | 969 | 844 | 1 / 11 (sur 15) | 9/82 |  |
| `/menus/[id]` | ⟳ / | 973 | 1439 | 1 / 12 (sur 27) | 40/116 |  |
| `/menus/[id]/fabrication` | ○ |  |  |  |  |  |
| `/menus/allergenes` | ✓ | 903 | 1149 | 0 / 11 (sur 14) | 9/86 |  |
| `/menus/categories` | ✓ | 991 | 2536 | 1 / 131 (sur 165) | 8/73 |  |
| `/menus/importer` | ✓ | 899 | 886 | 2 / 12 (sur 15) | 8/78 |  |
| `/menus/nouvelle` | ✓ | 965 | 2775 | 31 / 52 (sur 57) | 37/186 |  |
| `/menus/repas-personnel` | ✓ | 895 | 2067 | 4 / 14 (sur 27) | 24/114 |  |

## Application : modules (2)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/modules` | ✓ | 964 | 3934 | 0 / 46 (sur 51) | 92/201 |  |
| `/modules/[slug]` | ○ |  |  |  |  |  |

## Application : moi (5)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/moi` | ⟳ /mon-planning | 1035 | 844 | 0 / 1 (sur 1) | 0/20 |  |
| `/moi/equipe` | ✓ | 821 | 844 | 0 / 8 (sur 13) | 14/86 |  |
| `/moi/pointer` | ✓ | 820 | 844 | 0 / 7 (sur 12) | 6/71 |  |
| `/moi/profil` | ⟳ /mon-planning/moi | 959 | 844 | 0 / 5 (sur 5) | 0/29 |  |
| `/moi/signer/[id]` | ○ |  |  |  |  |  |

## Application : notifications (4)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/notifications` | ✓ | 853 | 1100 | 0 / 8 (sur 29) | 7/80 |  |
| `/notifications/historique` | ✓ | 898 | 1198 | 0 / 13 (sur 21) | 34/105 | scrollable-region-focusable |
| `/notifications/modeles` | ✓ | 902 | 1405 | 70 / 163 (sur 241) | 557/824 |  |
| `/notifications/preferences` | ✓ | 1037 | 2275 | 54 / 64 (sur 72) | 45/145 |  |

## Application : nouveautes (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/nouveautes` | ⟳ / | 1383 | 1300 | 1 / 12 (sur 27) | 40/114 |  |

## Application : planning (5)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/planning` | ✓ | 1149 | 1327 | 27 / 60 (sur 64) | 143/248 |  |
| `/planning/bande-heures` | ✓ | 989 | 1238 | 3 / 11 (sur 15) | 42/129 | scrollable-region-focusable |
| `/planning/modeles` | ✓ | 1006 | 3533 | 11 / 64 (sur 68) | 74/221 |  |
| `/planning/proposition` | ✓ | 888 | 3404 | 21 / 33 (sur 37) | 84/228 |  |
| `/planning/signatures` | ✓ | 912 | 1516 | 4 / 24 (sur 30) | 25/101 |  |

## Application : plateforme (26)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/plateforme` | ✓ | 841 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/[id]` | ○ |  |  |  |  |  |
| `/plateforme/[id]/supprimer` | ○ |  |  |  |  |  |
| `/plateforme/achats` | ✓ | 902 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/affichage` | ✓ | 950 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/avoirs` | ✓ | 865 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/commandes` | ✓ | 815 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/commandes/[id]` | ○ |  |  |  |  |  |
| `/plateforme/contrats` | ✓ | 821 | 1149 | 0 / 8 (sur 13) | 5/71 |  |
| `/plateforme/equipe` | ✓ | 875 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/fiches` | ✓ | 872 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/fiches/[id]` | ○ |  |  |  |  |  |
| `/plateforme/groupes` | ✓ | 862 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/groupes/[id]` | ○ |  |  |  |  |  |
| `/plateforme/haccp` | ✓ | 832 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/haccp/actions` | ✓ | 858 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/haccp/releves` | ✓ | 915 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/inventaires` | ✓ | 913 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/inventaires/[id]` | ○ |  |  |  |  |  |
| `/plateforme/marketing` | ✓ | 891 | 1149 | 0 / 8 (sur 13) | 5/71 |  |
| `/plateforme/marketing/avis` | ✓ | 814 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/phototheque` | ✓ | 842 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/plannings` | ✓ | 817 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/pointages` | ✓ | 811 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/salaries` | ✓ | 825 | 1149 | 0 / 8 (sur 13) | 5/69 |  |
| `/plateforme/site` | ✓ | 801 | 1149 | 0 / 8 (sur 13) | 5/69 |  |

## Application : pointeuse (8)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/pointeuse` | ✓ | 1133 | 1595 | 0 / 17 (sur 25) | 28/150 |  |
| `/pointeuse/appareils` | ✓ | 821 | 844 | 0 / 11 (sur 18) | 6/83 |  |
| `/pointeuse/borne` | ✓ | 927 | 1416 | 0 / 11 (sur 26) | 37/129 |  |
| `/pointeuse/codes` | ⟳ /pointeuse/reglages | 1201 | 1097 | 4 / 15 (sur 24) | 5/91 |  |
| `/pointeuse/emargement` | ✓ | 1021 | 1088 | 3 / 20 (sur 29) | 37/139 |  |
| `/pointeuse/paie` | ✓ | 1076 | 1409 | 2 / 23 (sur 31) | 46/151 | scrollable-region-focusable |
| `/pointeuse/reglages` | ✓ | 1279 | 1097 | 4 / 15 (sur 24) | 5/92 |  |
| `/pointeuse/semaine` | ✓ | 922 | 881 | 0 / 11 (sur 19) | 42/132 |  |

## Application : produits (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/produits/credits` | ✓ | 787 | 844 | 0 / 8 (sur 13) | 5/68 |  |

## Application : profil (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/profil` | ✓ | 790 | 1638 | 0 / 15 (sur 20) | 21/104 |  |

## Application : recherche (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/recherche` | ✓ | 788 | 844 | 0 / 7 (sur 14) | 5/71 |  |

## Application : referencement (2)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/referencement` | ✓ | 1286 | 6993 | 21 / 90 (sur 127) | 369/606 |  |
| `/referencement/partout` | ✓ | 1599 | 1621 | 15 / 24 (sur 46) | 22/144 |  |

## Application : reputation (13)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/reputation` | ✓ | 1087 | 2301 | 0 / 15 (sur 30) | 61/183 |  |
| `/reputation/[id]` | ✓ | 1033 | 1096 | 2 / 11 (sur 20) | 10/91 |  |
| `/reputation/actualites` | ✓ | 1100 | 2781 | 0 / 7 (sur 25) | 49/154 |  |
| `/reputation/actualites/[id]` | ✓ | 1022 | 1173 | 0 / 12 (sur 22) | 15/106 |  |
| `/reputation/actualites/nouvelle` | ✓ | 1040 | 1173 | 0 / 12 (sur 22) | 15/106 |  |
| `/reputation/actualites/reglages` | ✓ | 1077 | 2441 | 17 / 33 (sur 43) | 19/141 |  |
| `/reputation/analyse` | ✓ | 1063 | 1582 | 0 / 10 (sur 19) | 61/254 | scrollable-region-focusable |
| `/reputation/fiche` | ✓ | 1016 | 2381 | 1 / 10 (sur 19) | 31/139 |  |
| `/reputation/google` | ✓ | 914 | 844 | 0 / 7 (sur 15) | 5/83 |  |
| `/reputation/lien` | ✓ | 1044 | 2972 | 3 / 25 (sur 37) | 28/129 |  |
| `/reputation/partout` | ✓ | 856 | 3134 | 6 / 36 (sur 73) | 25/172 |  |
| `/reputation/photos` | ✓ | 859 | 1096 | 2 / 11 (sur 20) | 10/91 |  |
| `/reputation/reponses` | ✓ | 891 | 1524 | 0 / 10 (sur 25) | 8/104 |  |

## Application : reservations-google (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/reservations-google` | ✓ | 875 | 2210 | 6 / 32 (sur 56) | 50/197 |  |

## Application : rh (15)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/rh` | ✓ | 918 | 1010 | 0 / 11 (sur 18) | 14/90 |  |
| `/rh/absences` | ✓ | 858 | 844 | 0 / 15 (sur 22) | 12/84 |  |
| `/rh/acomptes` | ✓ | 874 | 844 | 0 / 20 (sur 27) | 19/90 |  |
| `/rh/affichages` | ✓ | 890 | 4827 | 13 / 85 (sur 105) | 233/358 | color-contrast |
| `/rh/bande-heures` | ✓ | 961 | 989 | 0 / 13 (sur 20) | 20/110 |  |
| `/rh/bulletins` | ✓ | 955 | 1324 | 0 / 18 (sur 25) | 21/108 |  |
| `/rh/bulletins/[id]` | ○ |  |  |  |  |  |
| `/rh/conges` | ✓ | 958 | 1051 | 0 / 22 (sur 29) | 21/123 |  |
| `/rh/controle` | ✓ | 1047 | 2464 | 0 / 42 (sur 51) | 44/155 |  |
| `/rh/entretiens` | ✓ | 1078 | 1448 | 0 / 31 (sur 38) | 41/135 |  |
| `/rh/entretiens/[id]` | ○ |  |  |  |  |  |
| `/rh/fin-de-mois` | ✓ | 991 | 1575 | 0 / 20 (sur 27) | 90/193 |  |
| `/rh/masse-salariale` | ✓ | 1096 | 4298 | 14 / 44 (sur 51) | 354/777 | definition-list scrollable-region-focusable |
| `/rh/objectifs` | ✓ | 946 | 1794 | 2 / 24 (sur 31) | 26/112 |  |
| `/rh/presence` | ✓ | 1210 | 1311 | 0 / 20 (sur 27) | 88/221 |  |

## Application : stocks (15)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/stocks` | ✓ | 772 | 1169 | 0 / 8 (sur 8) | 5/66 |  |
| `/stocks/dates-limites` | ✓ | 798 | 1169 | 0 / 8 (sur 8) | 5/68 |  |
| `/stocks/ecarts` | ✓ | 976 | 1113 | 0 / 13 (sur 16) | 12/81 |  |
| `/stocks/inventaires` | ✓ | 1061 | 1778 | 4 / 14 (sur 22) | 17/114 |  |
| `/stocks/inventaires/[id]` | ✓ | 993 | 844 | 1 / 10 (sur 11) | 10/73 |  |
| `/stocks/inventaires/importer` | ✓ | 932 | 844 | 1 / 10 (sur 11) | 10/72 |  |
| `/stocks/pertes` | ✓ | 1040 | 1119 | 0 / 13 (sur 21) | 11/123 |  |
| `/stocks/produits/[id]` | ✓ | 861 | 1658 | 30 / 52 (sur 52) | 53/163 |  |
| `/stocks/produits/nouveau` | ✓ | 929 | 1658 | 30 / 52 (sur 52) | 53/162 |  |
| `/stocks/ratio-matiere` | ✓ | 1200 | 844 | 0 / 10 (sur 13) | 7/71 |  |
| `/stocks/rotation` | ✓ | 863 | 1169 | 0 / 8 (sur 8) | 5/68 |  |
| `/stocks/seuils` | ✓ | 891 | 1169 | 0 / 8 (sur 8) | 5/68 |  |
| `/stocks/transferts` | ✓ | 871 | 1169 | 0 / 8 (sur 8) | 5/66 |  |
| `/stocks/transferts/[id]` | ○ |  |  |  |  |  |
| `/stocks/transferts/nouveau` | ✓ | 762 | 1169 | 0 / 8 (sur 8) | 5/66 |  |

## Application : studio (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/studio/charte` | ⟳ /affichage/charte | 1132 | 1404 | 1 / 20 (sur 29) | 29/167 |  |

## Application : tablettes (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/tablettes` | ⟳ /haccp/appareils | 1010 | 844 | 0 / 7 (sur 18) | 6/83 |  |

## Application : ventes (6)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/ventes` | ✓ | 798 | 1958 | 1 / 19 (sur 24) | 137/275 |  |
| `/ventes/analyse` | ✓ | 950 | 4731 | 8 / 32 (sur 38) | 325/536 | color-contrast scrollable-region-focusable |
| `/ventes/reglages` | ✓ | 825 | 1903 | 0 / 20 (sur 25) | 24/104 |  |
| `/ventes/serveurs` | ✓ | 867 | 1035 | 0 / 16 (sur 21) | 28/113 |  |
| `/ventes/tickets` | ✓ | 1145 | 3957 | 0 / 22 (sur 27) | 353/805 |  |
| `/ventes/tickets/detail` | ✓ | 963 | 1149 | 0 / 9 (sur 14) | 5/67 |  |

## Application : whatsapp (1)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/whatsapp` | ✓ | 1028 | 1867 | 0 / 14 (sur 20) | 15/100 |  |

## Hors application (53)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/acces-refuse` | — |  |  |  |  |  |
| `/allergenes/[jeton]` | — |  |  |  |  |  |
| `/bienvenue` | — |  |  |  |  |  |
| `/carte/[jeton]` | — |  |  |  |  |  |
| `/cgu` | — |  |  |  |  |  |
| `/confidentialite` | — |  |  |  |  |  |
| `/controle` | — |  |  |  |  |  |
| `/decouvrir` | — |  |  |  |  |  |
| `/decouvrir/alternatives` | — |  |  |  |  |  |
| `/decouvrir/alternatives/[slug]` | — |  |  |  |  |  |
| `/decouvrir/calculateur` | — |  |  |  |  |  |
| `/decouvrir/comparateur` | — |  |  |  |  |  |
| `/decouvrir/demonstration` | — |  |  |  |  |  |
| `/decouvrir/ecosysteme` | — |  |  |  |  |  |
| `/decouvrir/faq` | — |  |  |  |  |  |
| `/decouvrir/groupes` | — |  |  |  |  |  |
| `/decouvrir/metiers` | — |  |  |  |  |  |
| `/decouvrir/modules/[slug]` | — |  |  |  |  |  |
| `/decouvrir/pourquoi` | — |  |  |  |  |  |
| `/decouvrir/securite` | — |  |  |  |  |  |
| `/decouvrir/solutions/[slug]` | — |  |  |  |  |  |
| `/demande-de-prix` | — |  |  |  |  |  |
| `/desabonnement` | — |  |  |  |  |  |
| `/devis-client` | — |  |  |  |  |  |
| `/hors-application` | — |  |  |  |  |  |
| `/inscription` | — |  |  |  |  |  |
| `/inscription/confirmer` | — |  |  |  |  |  |
| `/inscription/renvoyer` | — |  |  |  |  |  |
| `/installation` | — |  |  |  |  |  |
| `/login` | — |  |  |  |  |  |
| `/login/verification` | — |  |  |  |  |  |
| `/ma-reservation/[jeton]` | — |  |  |  |  |  |
| `/mentions-legales` | — |  |  |  |  |  |
| `/mon-planning` | — |  |  |  |  |  |
| `/mon-planning/absences` | — |  |  |  |  |  |
| `/mon-planning/acompte` | — |  |  |  |  |  |
| `/mon-planning/documents` | — |  |  |  |  |  |
| `/mon-planning/documents/signer/[id]` | — |  |  |  |  |  |
| `/mon-planning/heures` | — |  |  |  |  |  |
| `/mon-planning/moi` | — |  |  |  |  |  |
| `/mon-planning/signature` | — |  |  |  |  |  |
| `/mon-planning/signer` | — |  |  |  |  |  |
| `/mot-de-passe-oublie` | — |  |  |  |  |  |
| `/nuisibles/[jeton]` | — |  |  |  |  |  |
| `/reinitialiser` | — |  |  |  |  |  |
| `/reserver/[jeton]` | — |  |  |  |  |  |
| `/reserver/[jeton]/groupe` | — |  |  |  |  |  |
| `/restaurant/[slug]` | — |  |  |  |  |  |
| `/sans-organisation` | — |  |  |  |  |  |
| `/signer` | — |  |  |  |  |  |
| `/sous-traitance` | — |  |  |  |  |  |
| `/tablette` | — |  |  |  |  |  |
| `/verifier/[jeton]` | — |  |  |  |  |  |

## Masquées (interrupteurs) (98)

| Route | État | Ordi ms | Tél. hauteur | Cibles tél. <24 / <44 | Texte <12 px (ordi) | axe |
|---|---|---|---|---|---|---|
| `/alertes` | — |  |  |  |  |  |
| `/automatisations` | — |  |  |  |  |  |
| `/automatisations/brouillons` | — |  |  |  |  |  |
| `/automatisations/brouillons/[id]` | — |  |  |  |  |  |
| `/automatisations/validations` | — |  |  |  |  |  |
| `/boite-mail` | — |  |  |  |  |  |
| `/boite-mail/[id]` | — |  |  |  |  |  |
| `/boite-mail/boites` | — |  |  |  |  |  |
| `/boite-mail/factures` | — |  |  |  |  |  |
| `/boite-mail/reponses` | — |  |  |  |  |  |
| `/commercial` | — |  |  |  |  |  |
| `/commercial/[id]` | — |  |  |  |  |  |
| `/commercial/menus` | — |  |  |  |  |  |
| `/commercial/menus/[id]` | — |  |  |  |  |  |
| `/commercial/menus/nouveau` | — |  |  |  |  |  |
| `/commercial/nouveau` | — |  |  |  |  |  |
| `/configuration` | — |  |  |  |  |  |
| `/configuration/carte` | — |  |  |  |  |  |
| `/configuration/fournisseurs` | — |  |  |  |  |  |
| `/configuration/salaries` | — |  |  |  |  |  |
| `/conformite` | — |  |  |  |  |  |
| `/conformite/affichages` | — |  |  |  |  |  |
| `/conformite/calendrier` | — |  |  |  |  |  |
| `/conformite/duerp` | — |  |  |  |  |  |
| `/conformite/profil` | — |  |  |  |  |  |
| `/conformite/registres` | — |  |  |  |  |  |
| `/conformite/rgpd` | — |  |  |  |  |  |
| `/conformite/rh` | — |  |  |  |  |  |
| `/conformite/sos` | — |  |  |  |  |  |
| `/conformite/sos/[organisme]` | — |  |  |  |  |  |
| `/connect` | — |  |  |  |  |  |
| `/connect/[provider]` | — |  |  |  |  |  |
| `/connect/comptes` | — |  |  |  |  |  |
| `/devis` | — |  |  |  |  |  |
| `/devis/[id]` | — |  |  |  |  |  |
| `/devis/[id]/modifier` | — |  |  |  |  |  |
| `/devis/nouveau` | — |  |  |  |  |  |
| `/documents` | — |  |  |  |  |  |
| `/documents/[id]` | — |  |  |  |  |  |
| `/documents/nouveau` | — |  |  |  |  |  |
| `/equipe/competences` | — |  |  |  |  |  |
| `/equipe/entretiens` | — |  |  |  |  |  |
| `/equipe/formations` | — |  |  |  |  |  |
| `/equipe/integration` | — |  |  |  |  |  |
| `/equipe/recrutement` | — |  |  |  |  |  |
| `/groupe` | — |  |  |  |  |  |
| `/groupe/flux` | — |  |  |  |  |  |
| `/groupe/resume` | — |  |  |  |  |  |
| `/intelligence` | — |  |  |  |  |  |
| `/intelligence/actions` | — |  |  |  |  |  |
| `/intelligence/actions/[id]` | — |  |  |  |  |  |
| `/intelligence/recommandations` | — |  |  |  |  |  |
| `/intelligence/reglages` | — |  |  |  |  |  |
| `/investissements` | — |  |  |  |  |  |
| `/investissements/[id]` | — |  |  |  |  |  |
| `/investissements/[id]/modifier` | — |  |  |  |  |  |
| `/investissements/nouveau` | — |  |  |  |  |  |
| `/maintenance` | — |  |  |  |  |  |
| `/maintenance/couts` | — |  |  |  |  |  |
| `/maintenance/equipements/[id]` | — |  |  |  |  |  |
| `/maintenance/panne` | — |  |  |  |  |  |
| `/maintenance/pannes/[id]` | — |  |  |  |  |  |
| `/menus/correspondances` | — |  |  |  |  |  |
| `/menus/engineering` | — |  |  |  |  |  |
| `/pointeuse/telephone` | — |  |  |  |  |  |
| `/rapports` | — |  |  |  |  |  |
| `/rapports/fermeture` | — |  |  |  |  |  |
| `/rapports/fermeture/flash` | — |  |  |  |  |  |
| `/reseaux-sociaux` | — |  |  |  |  |  |
| `/reseaux-sociaux/[id]` | — |  |  |  |  |  |
| `/reseaux-sociaux/idees` | — |  |  |  |  |  |
| `/reseaux-sociaux/nouveau` | — |  |  |  |  |  |
| `/reseaux-sociaux/reglages` | — |  |  |  |  |  |
| `/reseaux-sociaux/statistiques` | — |  |  |  |  |  |
| `/reservations` | — |  |  |  |  |  |
| `/reservations/[id]` | — |  |  |  |  |  |
| `/reservations/[id]/modifier` | — |  |  |  |  |  |
| `/reservations/attente` | — |  |  |  |  |  |
| `/reservations/horaires` | — |  |  |  |  |  |
| `/reservations/nouvelle` | — |  |  |  |  |  |
| `/reservations/plateformes` | — |  |  |  |  |  |
| `/reservations/service` | — |  |  |  |  |  |
| `/salle` | — |  |  |  |  |  |
| `/salle/[id]` | — |  |  |  |  |  |
| `/service` | — |  |  |  |  |  |
| `/service/caisse` | — |  |  |  |  |  |
| `/service/incidents` | — |  |  |  |  |  |
| `/service/liaison` | — |  |  |  |  |  |
| `/studio` | — |  |  |  |  |  |
| `/studio/[id]` | — |  |  |  |  |  |
| `/studio/mediatheque` | — |  |  |  |  |  |
| `/studio/nouveau` | — |  |  |  |  |  |
| `/tableau-de-bord` | — |  |  |  |  |  |
| `/taches` | — |  |  |  |  |  |
| `/taches/gestion` | — |  |  |  |  |  |
| `/taches/historique` | — |  |  |  |  |  |
| `/ventes/challenges` | — |  |  |  |  |  |
| `/ventes/challenges/[id]` | — |  |  |  |  |  |
