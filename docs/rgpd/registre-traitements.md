# Registre des traitements d'ALTAIR en tant que sous-traitant (RGPD art. 30.2)

À relire et dater par Jonas. Dernière préparation : 19/12/2026, à partir du code v0.618.

**Sous-traitant :** AJM, éditeur d'ALTAIR, président Jonas. Contact : adresse indiquée sur `/confidentialite`.
**Délégué à la protection des données :** non désigné (pas obligatoire à ce jour : pas de suivi régulier et systématique à
grande échelle ni de données sensibles à grande échelle ; à revoir au-delà de quelques dizaines de restaurants).

## Catégories de traitements faits pour le compte des restaurants

| Traitement | Personnes | Données | Durée | Sous-traitants ultérieurs |
|---|---|---|---|---|
| Gestion du personnel (fiches, contrats, documents, DPAE) | salariés, anciens salariés | identité, coordonnées, contrat, rémunération, NIR et IBAN (chiffrés), titre de travail, documents (chiffrés) | tant que le compte existe ; le restaurant garde ce que la loi lui impose | OVH (hébergement), Backblaze (copie chiffrée) |
| Planning et pointage | salariés | horaires, pointages, photo et signature (31 jours), distance au restaurant (pas les coordonnées) | photos 31 jours, pointages tant que le compte existe | OVH, Backblaze |
| HACCP et registres | salariés (auteur du relevé) | nom de l'auteur, relevés, photos d'étiquettes (6 mois) | tant que le compte existe | OVH, Backblaze |
| Clients, réservations, fidélité, newsletters | clients du restaurant | nom, téléphone, e-mail, anniversaire, consentements, allergies (donnée de santé, en clair en base mais cloisonnée ; chiffrement prévu, K-645) | tant que le restaurant garde la fiche | OVH, Backblaze, Google (e-mails), Google Wallet (si le client ajoute sa carte) |
| Achats et fournisseurs | contacts fournisseurs | nom, e-mail, téléphone | tant que le compte existe | OVH, Backblaze, Google (e-mails) |
| Notifications des applications | utilisateurs des applis | jeton de l'appareil, texte de la notification | jeton jusqu'à la déconnexion | Google Firebase, Apple |
| Assistant IA (seulement si activé avec la clé du restaurant) | selon la question | question et données nécessaires à la réponse | selon le fournisseur choisi par le restaurant | fournisseur choisi par le restaurant |

## Transferts hors Union européenne

Google, Apple et le fournisseur d'IA éventuel peuvent traiter des données aux États-Unis (cadre EU-US Data Privacy
Framework). L'hébergement (OVH, France) et la copie de secours (Backblaze, Union européenne, chiffrée avant l'envoi)
restent en Europe.

## Mesures de sécurité (art. 32), vérifiées par l'audit cyber du 19/12/2026

Cloisonnement des restaurants dans la base (RLS) et dans le code, droits par rôle contrôlés côté serveur, chiffrement
des échanges (TLS 1.2/1.3, HSTS) et des données sensibles, mots de passe argon2id, blocage progressif des essais de
connexion, journal des actions en ajout seul et chaîné, sauvegarde quotidienne chiffrée hors serveur, restauration
testée sur une copie isolée. Détail : `SECURITY.md`.
