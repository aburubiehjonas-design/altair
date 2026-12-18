# Registre des traitements de données d'AJM (éditeur d'ALTAIR)

RGPD, article 30. Tenu par AJM, SAS, SIREN 980 376 040. Mis à jour le 18/12/2026 (v0.605, audit juridique J-10).
À relire à chaque nouveau module qui touche des données personnelles.

## A. AJM responsable du traitement

| Traitement | Personnes | Données | But et base légale | Durée | Destinataires |
|---|---|---|---|---|---|
| Comptes ALTAIR | Membres des restaurants | Prénom, nom, e-mail, empreinte du mot de passe, rôle | Fournir le service (contrat) | Durée du compte, puis 30 jours | AJM, hébergeur OVH (France) |
| Sécurité et journal | Membres | Adresse IP, navigateur, tentatives refusées, journal des actions | Protéger les comptes, prouver les modifications (intérêt légitime) | Selon la politique de confidentialité | AJM, OVH |
| E-mails de service | Membres | E-mail, contenu du message | Envoyer les e-mails du service (contrat) | Boîte d'envoi | Google (Gmail), transfert encadré (cadre UE-États-Unis) |
| Assistance | Membres | Connexion d'assistance (date, durée, personne d'ALTAIR) | Aider le membre (contrat) | Journal du compte | AJM |

## B. AJM sous-traitant des restaurants

Chaque restaurant est responsable des données qu'il enregistre ; AJM les traite pour lui selon le contrat de
sous-traitance (`/sous-traitance`). Catégories : salariés (identité, contrat, planning, heures, absences, documents,
numéro de sécurité sociale et IBAN chiffrés, signature et photo de pointage effacées après 31 jours, distance au
pointage par téléphone), clients du restaurant (coordonnées, réservations, accords, allergies signalées, avis, carte de
fidélité), fournisseurs.

Sous-traitants ultérieurs : OVH (hébergement, France), Google (e-mails ; fiche d'établissement si le restaurant la
relie), Meta, Pennylane, URSSAF (DPAE), Backblaze (copie chiffrée hors serveur), seulement quand le service est utilisé.

## C. Sécurité

Voir l'audit de sécurité du 18/12/2026 (88/100) : chiffrement des données sensibles, isolation par organisation
(RLS), journal d'audit, sauvegardes quotidiennes et copie chiffrée hors serveur.
