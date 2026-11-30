-- v0.128 : le porteur retire les check-lists d'ouverture et de fermeture (« ça ne sert à rien »).
-- Les modèles existants sont archivés (jamais supprimés : ils restent restaurables depuis HACCP › Check-lists, l'historique des passages est conservé).
UPDATE "checklist_templates" SET "archived_at" = now()
WHERE "archived_at" IS NULL
  AND ("moment" IN ('ouverture', 'fermeture')
       OR lower("name") IN ('ouverture', 'fermeture', 'ouverture cuisine', 'fermeture cuisine', 'ouverture salle', 'fermeture salle'));
