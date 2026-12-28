# Abonnement à ALTAIR : prélèvement par la banque de l'éditeur

Une formule : 249 € HT par mois et par restaurant, tous les modules, engagement d'un an repris pour un an. Aucun prestataire de
paiement : le membre signe dans ALTAIR, le fondateur prélève avec sa banque. Décision : ADR-470. Limites : K-3380.

**Offre masquée depuis le 28/12/2026 (demande du porteur) : l'inscription est ouverte, sans paiement.** Rien n'est supprimé, tout
dépend de `OFFER_SHOWN` dans `src/lib/billing/switch.ts`. Masquée : aucun prix sur le site ni dans l'aide, pages d'abonnement
fermées, aucune période gratuite ouverte, aucune facture, aucun e-mail, aucun accès coupé, article 4 des CGU « sans facturation ».

## Remettre l'offre en vente (seulement si le porteur le demande)
1. `OFFER_SHOWN = true`, nouvelle date de version légale (`src/lib/site/legal.ts`), textes relus.
2. Prévenir les membres au moins 30 jours avant (article 4 des CGU en vigueur) et repartir d'une période gratuite entière : les
   périodes ouvertes du 26 au 28/12/2026 ont continué à courir en base, les remettre à jour avant.
3. Adapter `tests/unit/offre-masquee.test.ts`, `tests/integration/offre-masquee.test.ts` et l'étape e2e « offre payante masquée ».
Les autres tests vérifient toujours le module : `tests/setup-env.ts` met `ALTAIR_OFFRE_PAYANTE=1` (jamais en ligne).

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
