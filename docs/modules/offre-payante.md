# Offre payante : ouverture pas à pas

Rien ne s'ouvre sans l'accord explicite du porteur. Tant que les deux clés Stripe ne sont pas sur le serveur, personne ne
paie et personne n'est coupé. Règles et choix : ADR-390. Limites : K-790.

## Avant l'accord (sans effet pour les membres)
1. **Compte Stripe au nom d'AJM**, distinct de toute autre activité. Terminer la vérification d'identité et ajouter
   l'IBAN qui recevra les virements.
2. **Moyens de paiement** : activer la carte et le prélèvement SEPA.
3. **Relances** (Facturation › Recouvrement) : activer les nouvelles tentatives pour la carte et pour le SEPA. Après la
   dernière tentative, laisser l'abonnement en retard : c'est ALTAIR qui coupe l'accès.
4. **E-mails aux clients** : factures finalisées, paiements refusés, et avis avant prélèvement SEPA (promis dans les CGU).
5. **Essai avec les clés de test, sur un ALTAIR local**, jamais en ligne (le déploiement refuse une clé de test) :
   - carte acceptée, refusée, avec validation 3-D Secure ;
   - IBAN accepté, puis rejeté après quelques jours ;
   - deux sociétés, remise, changement de modules, résiliation ;
   - lire une facture : nom, SIREN, TVA, mentions.
6. **Relectures** : conditions d'utilisation par l'avocat, TVA et facture électronique par l'expert-comptable.

## Le jour de l'ouverture
1. Accord écrit du porteur, puis version, migration et date des CGU mises à jour, fusion de la PR seule.
2. Dans Stripe, rubrique Webhooks, ajouter `https://altair.paris/api/stripe/webhook` avec les événements de
   `WEBHOOK_EVENTS` (`src/lib/services/billing/readiness.ts`).
3. Le porteur pose lui-même `STRIPE_SECRET_KEY` et `STRIPE_WEBHOOK_SECRET` dans les secrets GitHub, puis un déploiement.
4. **Admin ALTAIR › Site › Offre payante** : les six contrôles doivent être verts. « Ce n'est pas celui d'AJM » : retirer
   les clés tout de suite.
5. Premier vrai abonnement sur un compte du porteur, puis remboursement dans Stripe.
6. Seulement après : « Leur donner l'offre de lancement » pour les membres déjà inscrits. Le bouton envoie un e-mail.

## Revenir en arrière
Retirer les deux secrets, puis déployer : plus aucun membre n'est coupé. Les abonnements déjà pris continuent d'être
débités par Stripe : les suspendre ou les arrêter dans Stripe.
