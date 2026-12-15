# Matrice de couverture et éléments non vérifiés

## 1. Matrice de couverture
| Périmètre | Pages | Vérifié techniquement (mesures) | Vérifié visuellement (captures regardées) | Non vérifié |
|---|---|---|---|---|
| Application connectée, visible | 279 | 253 à 1440, 390 et 768 px | ≈ 40 écrans clés, 19 à 7 tailles | 24 pages à identifiant sans lien trouvé (liste dans 03-inventaire-pages.md, ○) ; 2 adresses d'export (téléchargements) |
| Application connectée, masquée | 98 | statut calculé par pathHidden | — | contenu non audité (masqué par décision du porteur) |
| Hors application (site public, connexion, inscription, mot de passe, tablette, Mon planning, liens de signature, contrôleurs, nuisibles, réservation publique) | 53 | inventaire seulement | — | non parcourus (site vitrine audité par son fil ; applis par l'audit applis du 13/12) |
| Profils | 3 comptes de démonstration | propriétaire (toutes pages), gérant et lecture seule (accueil, menus) | oui | salarié sans accès de gestion, tablette appairée, administrateur de plateforme en assistance |
| Appareils | Chromium Playwright | 7 largeurs, souris et tactile simulés | oui | iPhone Safari, Android Chrome, iPad, lecteurs d'écran, vraie tablette murale |
| Réseau | local + 4G lente simulée | 6 écrans | — | premier chargement à froid, production |

## 2. Liste transparente des éléments non vérifiés
- **Production altair.paris** : non consultée (l'environnement d'audit ne la joint pas) ; tout est mesuré sur une copie locale v0.462 avec données fictives. Les volumes réels (15 restaurants, 400 salariés) peuvent allonger les listes et les temps.
- **Vrais appareils** : rendu Safari iOS (dates, polices, zones de sécurité), clavier virtuel, orientation paysage du téléphone, gestes de balayage.
- **Applications des stores et tablettes appairées** (HACCP, pointeuse, commande, Mon planning) : non parcourues ici ; auditées le 13/12 (APP-001 à 004) et par les audits de module.
- **Lecteurs d'écran** (VoiceOver, TalkBack, NVDA) et focus dans les modales : non testés.
- **Format des champs date** : vu en mm/jj/aaaa dans Chromium sans interface ; à confirmer sur un Chrome français et Safari (UX-24).
- **Temps de parcours** : seuls « valider un nettoyage depuis l'accueil » et « se déconnecter » sont mesurés ; les autres sont estimés (05-profils-et-parcours.md).
- **Pages à identifiant (○)** : 24 pages de détail sans lien rencontré pendant le parcours (bons de commande, entretiens, bulletins, fiches plateforme…).
- **Modules masqués** et **administration de la plateforme** en profondeur (/plateforme : parcourue en propriétaire mais sans données clientes réelles).
- **Contenu des e-mails, PDF et impressions** (bons de commande, affiches, dossiers HACCP) : hors périmètre écran.

## 3. Reproduire cet audit
Scripts dans [outils/](outils/) (Playwright global du conteneur, base locale `is_demo`, mot de passe passé par `DEMO_PASSWORD`) : `inventory.ts` (à lancer avec `npx tsx` depuis la racine du dépôt), `crawl.mjs desktop|phone|tablet`, `sizes.mjs`, `targets.mjs`, `navcount2.mjs`, `vitals.mjs`. Les chemins d'écriture pointent vers `/tmp/ux/` ; adapter avant usage.
