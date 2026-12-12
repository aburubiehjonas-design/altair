-- v0.380 : code à 6 chiffres obligatoire à chaque connexion du compte administrateur de la plateforme (ADR-2FA-ADMIN).
-- Un ancien secret d'authentification (activé avant le retrait de la double authentification, v0.191) pourrait ne plus
-- exister sur le téléphone : on le remet à zéro pour les administrateurs de la plateforme, afin qu'ils se connectent avec
-- leur mot de passe puis scannent un QR code neuf (avec de nouveaux codes de secours) au lieu d'être bloqués dehors.
UPDATE "users" SET "totp_secret_enc" = NULL, "totp_enabled_at" = NULL, "totp_last_step" = NULL WHERE "platform_admin" = true;--> statement-breakpoint
DELETE FROM "recovery_codes" WHERE "user_id" IN (SELECT "id" FROM "users" WHERE "platform_admin" = true);--> statement-breakpoint
DELETE FROM "mfa_challenges" WHERE "user_id" IN (SELECT "id" FROM "users" WHERE "platform_admin" = true);
