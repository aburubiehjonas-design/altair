# Registre des traitements d'ALTAIR en tant que sous-traitant (RGPD art. 30.2)

À relire et dater par Jonas. Dernière préparation : 23/12/2026, à partir du code v0.905.

**Sous-traitant :** AJM, éditeur d'ALTAIR, président Jonas. Contact : adresse indiquée sur `/confidentialite`.
**Délégué à la protection des données :** non désigné (pas obligatoire à ce jour : pas de suivi régulier et systématique à
grande échelle ni de données sensibles à grande échelle ; à revoir au-delà de quelques dizaines de restaurants).

## Catégories de traitements faits pour le compte des restaurants

| Traitement | Personnes | Données | Durée | Sous-traitants ultérieurs |
|---|---|---|---|---|
| Gestion du personnel (fiches, contrats, documents, DPAE) | salariés, anciens salariés | identité, coordonnées, contrat, rémunération, NIR et IBAN (chiffrés), titre de travail, documents (chiffrés) | voir « Durées appliquées » ; le restaurant garde ce que la loi lui impose | OVH (hébergement), Backblaze (copie chiffrée) |
| Planning et pointage | salariés | horaires, pointages, photo et signature (31 jours), distance au restaurant (pas les coordonnées) | photos 31 jours, pointages : voir « Durées appliquées » | OVH, Backblaze |
| HACCP et registres | salariés (auteur du relevé) | nom de l'auteur, relevés, photos d'étiquettes (6 mois) | tant que le compte existe | OVH, Backblaze |
| Clients, réservations, fidélité, newsletters | clients du restaurant | nom, téléphone, e-mail, anniversaire, consentements, allergies (donnée de santé, chiffrée au repos depuis la v0.773) | voir « Durées appliquées » | OVH, Backblaze, Google (e-mails), Google Wallet (si le client ajoute sa carte) |
| Achats et fournisseurs | contacts fournisseurs | nom, e-mail, téléphone | tant que le compte existe | OVH, Backblaze, Google (e-mails) |
| Notifications des applications | utilisateurs des applis | jeton de l'appareil, texte de la notification | jeton jusqu'à la déconnexion | Google Firebase, Apple |
| Assistant IA (seulement si activé avec la clé du restaurant) | selon la question | question et données nécessaires à la réponse | selon le fournisseur choisi par le restaurant | fournisseur choisi par le restaurant |
| Suivi des erreurs (à partir du 22/01/2027) | utilisateurs | message technique d'erreur, sans compte, restaurant ni adresse IP | 30 jours | Sentry (Allemagne) |

## Durées appliquées

Effacement ou anonymisation automatique chaque nuit, après un préavis de 30 jours au restaurant (Administration › Données ›
Conservation). Un test compare ce tableau aux règles du code (`src/lib/privacy/retention.ts`).

| Données | Durée | À partir de |
|---|---|---|
| Fiche d'un salarié parti | 5 ans | Départ (sortie des effectifs) |
| Bulletins de paie d'un salarié parti, avec son nom et sa date de naissance | 50 ans (Code du travail D3243-8) | Dépôt du bulletin |
| IBAN et numéro de sécurité sociale d'un salarié parti | 6 ans | Départ |
| Pointages | 3 ans | Jour pointé |
| Signatures de planning et du règlement d'hygiène | 5 ans | Signature |
| Candidats non retenus | 2 ans | Dernier contact |
| Clients inactifs | 3 ans | Dernière visite, réservation, demande, devis, tampon de fidélité ou modification |
| Prospects et demandes | 3 ans | Dernier contact |
| Devis acceptés | 10 ans | Date du devis |
| Devis refusés, expirés ou brouillons | 3 ans | Date du devis |
| Nom et coordonnées des réservations | 3 ans | Date du repas |
| Liste d'attente | 3 mois | Jour demandé |
| Destinataires des e-mails et WhatsApp marketing | 3 ans | Envoi |
| Journal des téléchargements de fichiers | 1 an | Téléchargement |
| E-mails envoyés par ALTAIR | 1 an | Création de l'e-mail |
| Photos HACCP (réception, nettoyage) | 3 ans | Prise de la photo |

Sessions et codes de connexion : 30 jours après leur expiration. Adresse IP du journal des actions : 12 mois.

## Transferts hors Union européenne

Google, Apple et le fournisseur d'IA éventuel peuvent traiter des données aux États-Unis (cadre EU-US Data Privacy
Framework). L'hébergement (OVH, France) et la copie de secours (Backblaze, Union européenne, chiffrée avant l'envoi)
restent en Europe.

## Mesures de sécurité (art. 32), vérifiées par l'audit cyber du 19/12/2026

Cloisonnement des restaurants dans la base (RLS) et dans le code, droits par rôle contrôlés côté serveur, chiffrement
des échanges (TLS 1.2/1.3, HSTS) et des données sensibles, mots de passe argon2id, blocage progressif des essais de
connexion, journal des actions en ajout seul et chaîné, sauvegarde quotidienne chiffrée hors serveur, restauration
testée sur une copie isolée. Détail : `SECURITY.md`.
