# Navigation : cartographie actuelle et proposition

## 1. Cartographie actuelle (mesurée le 15/12, propriétaire, ordinateur)
Trois étages : **catégories** en haut (`CategoryBar`), **pages** à gauche (`categoriesFor`, `src/lib/shell/categories.ts`), **onglets** dans la page (`SubNav` et onglets propres à chaque module). Au téléphone : logo + catégories qui défilent en haut, **barre du bas** (`tab-bar.tsx`), tiroir « Menu ».

| Catégorie | Entrées à gauche | Onglets dans les pages d'entrée | Remarques |
|---|---|---|---|
| HACCP | 1 (HACCP) | 6 (Aujourd'hui, Relevés, Livraisons, Nettoyage, Rappels produits, Tout le HACCP) + tuiles « Plus » | « Tout le HACCP » regroupe 14 pages (registres, dossier, réglages) |
| RH & Planning | 4 (Planning, Équipe, Pointeuse, RH) | Pointeuse 7, RH 5 | Planning et Équipe sans onglets |
| Achats | 9 (Accueil, Commander, Réceptions, Inventaire, Recettes, Fournisseurs et prix, Suivi, Tablettes et téléphones, Réglages) | Réceptions 5 (filtres), Inventaire 6 (3 pages + 3 filtres), Recettes 3, Fournisseurs et prix 5 (2 niveaux), Suivi 7 | onglets de pages et de filtres mélangés |
| Finance | 6 (Mon argent, Factures, À payer, Trésorerie, Ventes, Pennylane) | Mon argent 6, Factures 5 (filtres), Trésorerie 7, Pennylane 7 | Trésorerie et Pennylane = mêmes 7 onglets ; Masse salariale aussi en RH |
| Marketing | 12 (Ma carte, Affichage, Calendrier, Réservations Google, Clients, Newsletter, Google, Instagram, Facebook, WhatsApp…) | Google 15, Clients 10, Instagram 6, Facebook 6, Affichage 3 | Google mêle avis, fiche, photos, référencement, visibilité |
| Réglages | 2 (Administration, Mon compte) | — | « Mon compte » aussi en tête de /administration |
| **Total** | **33** | **132** | |

Barre du bas au téléphone (390 px) :

| Où | Onglets |
|---|---|
| Accueil, HACCP, Marketing, Réglages (propriétaire) | Accueil · Résultat · Inventaire · Commandes · HACCP · Menu |
| Accueil (gérant du Café) | Accueil · Planning · HACCP · Inventaire · Commandes · Menu |
| Accueil (lecture seule) | Accueil · Inventaire · Commandes · HACCP · Menu |
| RH & Planning | Planning · Pointeuse · Équipe · RH · Menu |
| Achats | Commande · Réception · **Menu (= accueil Achats)** · Inventaire · Recettes (pas de tiroir) |
| Finance | Mon argent · Factures · À payer · Trésorerie · Menu |

## 2. Problèmes structurels
- Trois logiques (UX-01) ; filtres présentés comme des onglets (UX-06) ; doublons (UX-07).
- Accueil absent du menu, colonne HACCP sur l'accueil (UX-04).
- Barre du bas incohérente, « Menu » à deux sens (UX-02) ; catégories coupées au téléphone (UX-03).
- Contexte restaurant choisi page par page (UX-10) ; pas de fil d'Ariane (UX-09) ; recherche orpheline (UX-05).

## 3. Proposition : une seule règle
**Catégorie (haut) → 5 à 7 pages (gauche) → pas d'onglet de navigation dans la page.** Les filtres deviennent des pastilles. Les pages rares sont rangées dans « Registres et réglages » du module. Aucune route n'est supprimée (les anciennes adresses restent ouvertes), aucun droit n'est changé : la liste vient toujours de `navigationFor` (permissions, packs, interrupteurs).

| Module | Pages à gauche (ordre = fréquence d'usage) | Barre du bas téléphone |
|---|---|---|
| **Accueil** | À faire (+ « Vos pages » récentes, UX-34) | Accueil · 3 raccourcis selon le rôle · Plus |
| **HACCP** | Aujourd'hui · Relevés · Livraisons · Nettoyage · Étiquettes DLC · Registres et dossier · Réglages HACCP | Aujourd'hui · Relevés · Nettoyage · Historique · Plus |
| **RH & Planning** | Planning · Pointeuse · Équipe · Congés et absences · Fin de mois · Contrôle et registres · Réglages RH | Planning · Pointeuse · Équipe · RH · Plus |
| **Achats** | Commander · Réceptions · Inventaire · Recettes · Fournisseurs · Suivi des commandes · Réglages Achats | Commander · Réceptions · Achats (accueil) · Inventaire · Plus |
| **Finance** | Mon argent · Factures · À payer · Trésorerie · Ventes · Analyses (Bénéfice, Résultat, Masse salariale…) · Pennylane | Mon argent · Factures · À payer · Trésorerie · Plus |
| **Marketing** | Affichage · Ma carte · Avis Google · Réseaux (Instagram, Facebook, WhatsApp) · Clients et newsletter · Réservations · Visibilité (fiche, référencement, calendrier) | Affiches · Ma carte · Avis · Clients · Plus |
| **Compte** (avatar) | Mon compte · Structure et administration · Appareils · Aide · Se déconnecter | — |

En-tête : Accueil · catégories · **sélecteur Restaurant** · (recherche si UX-05 accepté) · cloche · avatar. Au téléphone : logo · « Module ▾ » · cloche · avatar (UX-03). Maquettes : [maquettes/m1-navigation-ordinateur.webp](maquettes/m1-navigation-ordinateur.webp), [maquettes/m2-telephone-module-et-liste.webp](maquettes/m2-telephone-module-et-liste.webp).

## 4. Navigation par profil (respect des permissions existantes)
La structure est la même pour tous (loi de Jakob) ; ce qui change, c'est **ce qui est affiché** (droits) et **l'ordre de l'accueil** (règles de l'accueil À faire, UX-35).

| Profil | Ce qu'il voit en premier | Modules affichés (selon droits) | Barre du bas |
|---|---|---|---|
| Propriétaire de groupe, gérant 15 restaurants, DG | Accueil « Tous les restaurants » : urgences légales et argent, par restaurant | Tous + sélecteur Restaurant « Tous » | Accueil · Mon argent · Planning · HACCP · Plus |
| Directeur d'exploitation | Accueil filtré sur ses restaurants, retards HACCP, plannings non publiés | HACCP, RH, Achats, Finance (lecture) | Accueil · HACCP · Planning · Commandes · Plus |
| Directeur de restaurant, manager, directeur de salle | Accueil du restaurant selon l'heure (service : HACCP, présents) | HACCP, RH, Achats | Accueil · Planning · Pointeuse · HACCP · Plus |
| Responsable administratif, RH | Fin de mois, contrats, documents à signer | RH & Planning, Réglages | Planning · Équipe · RH · Plus |
| Contrôleur de gestion, comptable | Factures à vérifier, À payer, écarts | Finance, Achats (Suivi) | Mon argent · Factures · À payer · Plus |
| Responsable des achats | Commandes du jour, réceptions, hausses de prix | Achats | barre Achats |
| Chef, second de cuisine | Réceptions, HACCP du jour, inventaire, recettes | HACCP, Achats (Commander, Inventaire, Recettes) | Commander · Réceptions · HACCP · Inventaire · Plus |
| Commis, plongeur | Tablette HACCP de l'établissement (sans PIN) ; son planning dans Mon planning | aucun menu de gestion | tablette : sa barre propre (non vérifiée ici) |
| Serveur, barman, nouvel embauché | Mon planning, pointer (photo + signature), documents à signer | aucun menu de gestion | barre de Mon planning (non vérifiée dans cet audit) |
| Contrôleur d'hygiène, inspecteur du travail, URSSAF | Lien contrôleur en lecture seule (HACCP /haccp/controleur, pack contrôle RH) | aucun menu | — |
