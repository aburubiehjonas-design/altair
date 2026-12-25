# Marketing & réputation

Avis et fiche Google, réponses aux avis, Instagram et Facebook (publications programmées), newsletters, fidélité.

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/facebook`, `/facebook/connexion`, `/facebook/photos`, `/facebook/programmer`, `/facebook/statistiques`, `/instagram`, `/instagram/connexion`, `/instagram/photos`, `/instagram/profil`, `/instagram/programmer`, `/instagram/statistiques`, `/marketing`, `/marketing/[id]`, `/marketing/[id]/modifier`, `/marketing/nouvelle`, `/reputation`, `/reputation/[id]`, `/reputation/actualites`, `/reputation/actualites/[id]`, `/reputation/actualites/nouvelle`, `/reputation/actualites/reglages`, `/reputation/analyse`, `/reputation/fiche`, `/reputation/google`, `/reputation/lien`, `/reputation/partout`, `/reputation/photos`, `/reputation/reponses`, `/reseaux-sociaux`, `/reseaux-sociaux/[id]`, `/reseaux-sociaux/idees`, `/reseaux-sociaux/nouveau`, `/reseaux-sociaux/reglages`, `/reseaux-sociaux/statistiques`

## Services

`src/lib/services/marketing/commercial.ts`, `src/lib/services/marketing/google-booking-button.ts`, `src/lib/services/marketing/google-business.ts`, `src/lib/services/marketing/google-connection.ts`, `src/lib/services/marketing/google-fiche-edit.ts`, `src/lib/services/marketing/google-fiche.ts`, `src/lib/services/marketing/google-posts.ts`, `src/lib/services/marketing/google-posts-commun.ts`, `src/lib/services/marketing/google-posts-reglages.ts`, `src/lib/services/marketing/google-posts-brouillons.ts`, `src/lib/services/marketing/google-posts-visuels.ts`, `src/lib/services/marketing/google-posts-envoi.ts`, `src/lib/services/marketing/google-review-cleanup.ts`, `src/lib/services/marketing/group-bookings.ts`, `src/lib/services/marketing/loyalty-cards.ts`, `src/lib/services/marketing/loyalty.ts`, `src/lib/services/marketing/mail-replies.ts`, `src/lib/services/marketing/marketing-files.ts`, `src/lib/services/marketing/marketing.ts`, `src/lib/services/marketing/media.ts`, `src/lib/services/marketing/reply-keywords.ts`, `src/lib/services/marketing/reputation-policy.ts`, `src/lib/services/marketing/reputation.ts`, `src/lib/services/marketing/review-autopublish.ts`, `src/lib/services/marketing/avis-auto-actions.ts`, `src/lib/services/marketing/avis-auto-anciens.ts`, `src/lib/services/marketing/avis-auto-commun.ts`, `src/lib/services/marketing/avis-auto-programmation.ts`, `src/lib/services/marketing/avis-auto-publication.ts`, `src/lib/services/marketing/review-card.ts`, `src/lib/services/marketing/review-platforms.ts`, `src/lib/services/marketing/seo.ts`, `src/lib/services/marketing/social-insights.ts`, `src/lib/services/marketing/social.ts`, `src/lib/services/marketing/social-commun.ts`, `src/lib/services/marketing/social-reglages.ts`, `src/lib/services/marketing/social-connexion.ts`, `src/lib/services/marketing/social-page.ts`, `src/lib/services/marketing/social-images.ts`, `src/lib/services/marketing/social-envoi.ts`, `src/lib/services/marketing/studio.ts`, `src/lib/services/marketing/visibility.ts`, `src/lib/services/marketing/whatsapp.ts`

## Tables

Écrites : `booking_channels`, `customers`, `integration_connections`, `lead_activities`, `leads`, `loyalty_events`, `marketing_campaigns`, `quotes`, `reputation_settings`, `review_autopublish`, `review_publications`, `seo_profiles`.

Lues : `allergen_pages`, `audit_log`, `auth_throttle`, `automation_settings`, `campaign_recipients`, `email_outbox`, `establishments`, `google_post_settings`, `google_posts`, `group_booking_changes`, `group_bookings`, `loyalty_cards`, `loyalty_programs`, `loyalty_wallet_registrations`, `mail_accounts`, `mail_messages`, `mail_reply_drafts`, `mail_reply_templates`, `marketing_files`, `media_assets`, `membership_establishments`, `memberships`, `organizations`, `purchase_items`, `recipes`, `reputation_policies`, `reservation_exceptions`, `reservation_services`, `reservation_settings`, `reservations` et 12 autres.

## Règles

- Une publication part d'une photo du restaurant (Mes fichiers, Mes photos).
- Les accès Google et Meta sont ceux du restaurant ; l'état vérifié de chaque API est dans `src/lib/integrations/registry.ts`.

## Tests

61 fichiers de test importent ce module, dont : `tests/integration/audit-marketing-lot1.test.ts`, `tests/integration/audit-marketing-lot3.test.ts`, `tests/integration/audit-marketing-lot4.test.ts`, `tests/integration/marketing-sms.test.ts`, `tests/integration/marketing.test.ts`, `tests/integration/rentabilite-marketing.test.ts`, `tests/unit/marketing-simplifie.test.ts`, `tests/integration/automations.test.ts`, `tests/integration/automatisations-avancees.test.ts`, `tests/integration/cartes-fidelite.test.ts`, `tests/integration/closing-report.test.ts`, `tests/integration/commercial.test.ts`, `tests/integration/customer-tags.test.ts`, `tests/integration/google-fiche-edit.test.ts`, `tests/integration/google-fiche.test.ts` et 46 autres.
