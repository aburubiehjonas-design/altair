# Abonnement à ALTAIR : prélèvement par la banque de l'éditeur

Une formule : 249 € HT par mois et par restaurant, tous les modules, engagement d'un an repris pour un an. Aucun prestataire de
paiement : le membre signe dans ALTAIR, le fondateur prélève avec sa banque. Décision : ADR-470. Limites : K-3380.

## Ouvrir les abonnements (une fois)
1. Demander à la banque un contrat d'**émission de prélèvements SEPA** (type Core) et un **identifiant créancier (ICS)**.
2. Admin ALTAIR › Abonnements › Réglages : identifiant, IBAN qui reçoit l'argent, version du fichier demandée par la banque.
   Enregistrer ouvre les abonnements ; avant, personne ne peut signer et personne n'est coupé.
3. Facultatif : clé Pennylane, pour transmettre chaque facture au format électronique.
4. Membres inscrits avant l'offre : « Leur donner l'offre de lancement » (six mois gratuits). Le bouton envoie un e-mail.
5. Premier fichier : l'essayer avec un seul membre et le faire valider par la banque.

## Chaque mois
| Jour | Qui | Quoi |
| --- | --- | --- |
| 10 | ALTAIR | Factures du mois suivant, envoyées par e-mail : c'est aussi l'avis avant prélèvement (cinq jours) |
| 10 au 13 | Fondateur | Prélèvements › Créer le fichier, puis dépôt sur le site de la banque |
| 15, ou jour ouvré suivant | Banque | Débit |
| Deux jours ouvrés après | Fondateur | Signaler les refus, puis « Tout est encaissé » |
| 1er | ALTAIR | Accès fermé si le mois reste à régler ; rouvert dès « Virement reçu » |

## Règles
- **Premier mois** : prélevé s'il est signé au plus tard le 10 du mois d'avant ; sinon par virement, au jour près. L'accès ouvre à
  la réception. Un restaurant ajouté à un compte à jour a sept jours pour ce virement.
- **Restaurant sans abonnement** quand un autre du compte en a un : quatorze jours, et jamais avant la fin de la période gratuite.
- **Refus** : virement. Au deuxième fichier refusé de suite, ou tout de suite si le compte est fermé ou contesté, la société paie
  par virement jusqu'à un nouvel IBAN.
- **Remise** : 15 % sur chaque facture dès deux restaurants abonnés pour le mois facturé.
- **Fin** : rappel deux mois avant, arrêt en ligne jusqu'à un mois avant. Rappel non parti à temps : de mois en mois.
- **Factures** : numéros continus par année, jamais modifiées ; une erreur se corrige par un avoir. Gardées dix ans après
  l'exercice, mandats cinq ans après leur fin.
- **Fichier non confirmé** : le membre garde son accès ; l'oubli vient de l'éditeur, pas de lui.
- **Fichier refusé en entier par la banque** : « La banque a refusé tout le fichier », seulement si rien n'a été débité.

## Code
`src/lib/billing/` : règles pures (dates, prix, accès, fichier SEPA, texte signé, PDF). `src/lib/services/billing/` : base et gestes.
Écrans : `/administration/abonnement` (membre), `/plateforme/abonnements` (fondateur). Tests : `tests/unit/billing-pricing.test.ts`,
`tests/integration/billing.test.ts`.
