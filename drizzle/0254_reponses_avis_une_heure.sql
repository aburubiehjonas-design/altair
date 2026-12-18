-- v0.568 (demande du porteur du 18/12/2026) : les réponses automatiques aux avis Google partent 1 heure après la lecture de
-- l'avis, plus tout de suite. Les réglages enregistrés avec un délai plus court passent à 60 minutes ; un délai plus long reste.
UPDATE "review_autopublish" SET "levels" = (
  SELECT jsonb_object_agg(e.k, CASE
    WHEN jsonb_typeof(e.v -> 'delayMinutes') = 'number' AND (e.v ->> 'delayMinutes')::numeric < 60
      THEN jsonb_set(e.v, '{delayMinutes}', '60'::jsonb)
    ELSE e.v END)
  FROM jsonb_each("levels") AS e(k, v)
), "updated_at" = now()
WHERE EXISTS (
  SELECT 1 FROM jsonb_each("levels") AS e(k, v)
  WHERE jsonb_typeof(e.v -> 'delayMinutes') = 'number' AND (e.v ->> 'delayMinutes')::numeric < 60
);
