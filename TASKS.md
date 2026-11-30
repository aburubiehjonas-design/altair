

## Terminé (v0.131, 30/11/2026, résumé du groupe par SMS)
- [x] Sujet « Résumé du groupe » du centre de notifications (cloche, push, SMS par défaut) ; SMS court (CA HT, évolution, alertes urgentes, lien) aux membres destinataires de l'envoi programmé ; modèle de SMS fourni par le module.

## Terminé (v0.130, 30/11/2026, centre de notifications)
- [x] Point d'envoi unique `dispatchNotification` : cloche, e-mail Gmail, push (Web Push, VAPID), SMS par adaptateur (prestataire simulé)
- [x] Préférences par sujet et par canal, appareils push, numéro SMS, notification d'essai (`/notifications/preferences`)
- [x] Modèles de l'organisation (e-mail, push, SMS) et historique des envois (`/notifications/modeles`, `/notifications/historique`)
- [x] Modules branchés : idées, entraide, réservations en ligne, avis, automatisations, rapports, planning publié, absences
- [ ] Choisir un prestataire SMS si le porteur le décide (K-218)
- [ ] Vérifier le push sur un vrai téléphone après la mise en ligne (K-219)
- [ ] Ranger le rappel des messages non lus dans le centre (K-220)
