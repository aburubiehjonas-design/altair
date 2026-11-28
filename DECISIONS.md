# Registre des décisions (ADR)

| N° | Date | Décision | Raison | Réversible |
|---|---|---|---|---|
| ADR-001 | 27/11/2026 | Monolithe modulaire Next.js | Simplicité, une seule base de code, extraction possible plus tard | Oui |
| ADR-002 | 27/11/2026 | PostgreSQL + Drizzle (pas Supabase pour l'instant) | Pas de dépendance fournisseur ; SQL explicite ; hébergement UE au choix | Oui |
| ADR-003 | 27/11/2026 | Authentification maison (argon2id + sessions en base) plutôt qu'Auth.js | Contrôle total des sessions, du verrouillage et de l'audit ; pas d'OAuth nécessaire en Phase 1 | Oui (coût moyen) |
| ADR-004 | 27/11/2026 | decimal.js, NUMERIC(19,4) en base, arrondi demi-supérieur au centime | Exigence §7 : aucun flottant ; précision intermédiaire | Non sans migration |
| ADR-005 | 27/11/2026 | TVA des ventes calculée depuis le TTC (le TTC encaissé fait foi) ; HT source accepté à ±0,01 € | Cohérence avec les tickets et les clôtures de caisse | Oui |
| ADR-006 | 27/11/2026 | Charges proratisées au jour calendaire | Règle simple, explicable et reproductible ; alternatives (jours d'ouverture, CA) configurables plus tard | Oui |
| ADR-007 | 27/11/2026 | Import CSV tout-ou-rien | Évite les imports partiels silencieux | Oui |
| ADR-008 | 27/11/2026 | Format pivot CSV ALTAIR v1, faute d'export Cashpad analysé | Ne rien supposer du format Cashpad | Oui |
| ADR-009 | 27/11/2026 | Données de démo dans une organisation dédiée `is_demo` | Aucune donnée fictive mélangée aux réelles | Oui |
| ADR-010 | 27/11/2026 | Journal d'audit et lignes de ventes protégés par triggers PostgreSQL | Traçabilité indépendante du code applicatif | Oui |
| ADR-011 | 27/11/2026 | Composants UI écrits à la main (style shadcn) plutôt que la CLI shadcn | Peu de composants nécessaires, pas de génération réseau | Oui |
| ADR-013 | 28/11/2026 | VPS OVH unique : Docker Compose + Caddy + PostgreSQL conteneurisé | Choix du porteur ; simple, HTTPS automatique, hébergement France | Oui |
| ADR-014 | 28/11/2026 | Déploiement continu par GitHub Actions → GHCR → SSH, avec sauvegarde et retour arrière automatiques | Mise à jour sans action manuelle, sûre | Oui |
| ADR-015 | 28/11/2026 | Cohabitation possible avec Klencio sur le même VPS, derrière son reverse proxy, ressources limitées | Serveur existant largement dimensionné | Oui |
| ADR-012 | 27/11/2026 | pnpm | npm 10.9 échoue à résoudre l'arbre (bug arborist) | Oui |
| ADR-016 | 28/11/2026 | Serveur partagé : Docker rootless pour l'utilisateur `altair` (pas de démon système, pas de groupe docker), Nginx de Klencio en frontal | Règles de Klencio : pare-feu inchangé, aucun accès à ses fichiers, ports 80/443 à Nginx | Oui |
| ADR-017 | 28/11/2026 | Premier compte créé par une page `/installation` protégée par un jeton généré sur le serveur | Aucune commande à saisir par le porteur ; aucun secret dans une conversation | Oui |
| ADR-018 | 28/11/2026 | TOTP implémenté localement (node:crypto, testé sur les vecteurs RFC 4226/6238), secret chiffré AES-256-GCM avec une clé d'environnement générée sur le serveur | Aucune dépendance ni service externe ; KMS à envisager pour la commercialisation | Oui |
| ADR-019 | 28/11/2026 | Limitation de débit stockée dans PostgreSQL (table `auth_throttle`) plutôt que Redis | Instance unique ; pas de nouveau service à exploiter | Oui (Redis si plusieurs instances) |
| ADR-020 | 28/11/2026 | CSP : nonce + `strict-dynamic` pour les scripts, styles en ligne autorisés | Les attributs `style` de React sont nécessaires ; le risque majeur (exécution de script) est couvert | Oui |
| ADR-021 | 28/11/2026 | Factures d'achat saisies dans ALTAIR (lignes détaillées) plutôt qu'attendre Pennylane | Le prix unitaire par article (historique, alertes, futur coût matière) n'existe pas dans une écriture comptable ; Pennylane reste la référence comptable | Oui |
| ADR-022 | 28/11/2026 | TVA des achats calculée par taux sur la base, pas par ligne | Conforme à la présentation des factures françaises, réduit les écarts avec le TTC imprimé | Oui |
| ADR-023 | 28/11/2026 | Les achats alimentent le résultat estimé à la date de facture | Meilleure estimation disponible avant le suivi des stocks (K-019) | Oui |
| ADR-024 | 28/11/2026 | Inventaires et fiches techniques valorisés au dernier prix d'achat (pas de CMUP ni de FIFO) | Simple, compréhensible en cuisine, suffisant pour un établissement ; la valeur est figée à la validation | Remplacée pour le stock par ADR-033 (v0.12.0) |
| ADR-025 | 28/11/2026 | Les ingrédients des fiches sont les articles achetés (pas de référentiel produits séparé) | Le coût vient directement des factures, sans double saisie | Oui |
| ADR-026 | 28/11/2026 | Stock en continu calculé à la lecture (inventaire + factures − pertes), sans table de mouvements | Une seule source de vérité par fait (factures, pertes, inventaires), aucun double enregistrement à resynchroniser | Oui (table de mouvements si transferts ou ventes par plat) |
| ADR-027 | 28/11/2026 | Prix catalogue sur la fiche produit, utilisé seulement à défaut de facture | Le porteur saisit ses prix avant d'avoir des factures ; la facture reste prioritaire et la source est affichée | Oui |
| ADR-028 | 28/11/2026 | La réception d'une commande porte les quantités du stock ; la facture liée ne les recompte pas | Le stock suit ce qui est réellement livré, sans double comptage ; la facture reste la pièce comptable | Oui |
| ADR-029 | 28/11/2026 | Notes de version utilisateur dans `src/lib/releases.ts`, contrôlées par un test contre `package.json` et `CHANGELOG.md` | Le CHANGELOG est technique ; la page « Nouveautés » doit rester lisible et ne jamais oublier une version | Oui |
| ADR-030 | 28/11/2026 | La demande d'avoir est un suivi, sans effet comptable ; l'avoir saisi la solde et hérite de la commande (donc sans effet sur le stock si la livraison a été réceptionnée) | Ne jamais compter un remboursement espéré ; une seule source de vérité pour le stock | Oui |
| ADR-031 | 28/11/2026 | ALTAIR reste un site web installable (PWA) plutôt qu'une application App Store | Gratuit (pas de compte Apple payant), une seule base de code, mises à jour immédiates ; une application native reste possible plus tard | Oui |
| ADR-032 | 28/11/2026 | Sous-recettes = lignes de fiche pointant vers une autre fiche (pas de table « préparations » séparée) ; coût calculé à la lecture sur le graphe des fiches | Une seule notion de fiche, coût toujours à jour quand un prix change ; boucles et profondeur contrôlées à l'enregistrement | Oui |
| ADR-033 | 28/11/2026 | Méthode de valorisation (dernier prix, CUMP, FIFO) choisie par l'organisation et appliquée au stock uniquement ; les fiches techniques restent au dernier prix, et une mercuriale plus récente que le dernier achat l'emporte pour elles | Le stock suit des prix réellement payés ; la cuisine chiffre ses recettes au prix du jour | Oui |
| ADR-034 | 28/11/2026 | Lecture .xlsx par un lecteur interne (dézippage `fflate`, XML de la première feuille) plutôt qu'une bibliothèque tableur complète | Une seule petite dépendance sans code natif ; seules les valeurs de la première feuille sont utiles | Oui |
| ADR-035 | 28/11/2026 | Alertes calculées à la lecture depuis les services existants, sans table d'alertes | Toujours à jour, aucune donnée dupliquée ; une table deviendra utile pour les notifications et l'acquittement | Oui |
| ADR-036 | 28/11/2026 | Un avenant est une nouvelle ligne de contrat liée à la version qu'il modifie ; la version précédente se termine la veille | Historique complet et daté (planning, paie, documents à venir) sans écraser les conditions passées | Oui |
| ADR-037 | 28/11/2026 | NIR et IBAN chiffrés en base avec la clé existante (`ALTAIR_ENCRYPTION_KEY`), affichage masqué par défaut, en clair seulement pour `team.sensitive` avec trace d'audit | Données parmi les plus sensibles du RGPD ; une fuite de base ne les expose pas | Oui |
| ADR-038 | 28/11/2026 | Repos et absences stockés par jour (une ligne par journée ou demi-journée) plutôt qu'en périodes | Affichage et contrôles du planning jour par jour sans découpage ; une période se pose en une fois | Oui |
| ADR-039 | 28/11/2026 | Édition du planning par panneau piloté par l'URL (rendu serveur) plutôt que glisser-déposer | Fonctionne au doigt et sans JavaScript lourd ; le glisser-déposer pourra venir ensuite | Oui |
| ADR-040 | 28/11/2026 | Documents RH générés à la demande avec pdf-lib (JavaScript pur, polices standard) depuis les données du salarié, sans stockage ; seuls les documents signés seront conservés | Toujours à jour avec la fiche, aucune dépendance native ni navigateur côté serveur | Oui |
