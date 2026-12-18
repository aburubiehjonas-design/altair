-- Vraies données 18/12/2026 : la relecture automatique de Pennylane était désactivée par défaut, la dernière lecture restait
-- figée au jour de l'enregistrement du jeton. Toute connexion Pennylane avec un jeton est relue automatiquement (24 h).
UPDATE "integration_connections"
SET "auto_sync" = true, "next_sync_at" = now()
WHERE "provider" = 'pennylane' AND "secret_enc" IS NOT NULL AND "status" <> 'disabled' AND "auto_sync" = false;
