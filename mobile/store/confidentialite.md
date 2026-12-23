# Confidentialité des applications : ce qu'il faut déclarer aux stores

Audit RH du 19/12/2026 (lot 3, v0.632). À recopier dans **App Store Connect › App › Confidentialité de l'app** et
**Google Play Console › Contenu de l'application › Sécurité des données**. ALTAIR ne vend ni ne partage aucune donnée,
n'affiche aucune publicité et ne suit pas les personnes d'une application à l'autre (« tracking » : non).

| Donnée | Applications | Pourquoi | Liée à la personne | Obligatoire |
|---|---|---|---|---|
| Position précise (au moment du pointage seulement) | PLANNING, POINTEUSE | Pointer depuis le téléphone quand le restaurant a fixé une zone de pointage | Oui | Non (seulement si le pointage par téléphone est activé) |
| Photos (au moment du pointage seulement) | POINTEUSE | Preuve de présence, selon le réglage du restaurant | Oui | Non |
| Nom, adresse e-mail | toutes | Compte ALTAIR | Oui | Oui |
| Identifiant de l'appareil (jeton de notification) | toutes | Notifications (planning publié, demandes) | Oui | Non |
| Diagnostic : données de plantage (v0.806) | toutes | Corriger les pannes (Sentry, Allemagne, 30 jours ; ni compte, ni restaurant, ni adresse IP) | Non | Oui |
| Autres contenus (planning, relevés HACCP, commandes) | selon l'application | Fonctionnement du service | Oui | Oui |

La position n'est jamais lue en arrière-plan : seulement quand la personne appuie sur « Pointer ». Données chiffrées
en transit (HTTPS). Suppression du compte : sur demande au restaurant employeur ou via https://altair.paris/confidentialite.
