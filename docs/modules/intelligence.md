# Intelligence artificielle

Recommandations calculées, file d'actions, lecture de documents (OCR).

Fiche relevée dans le code le 19/12/2026 (v0.622, audit d'architecture ARC-05). Les tables sont décrites dans
[le dictionnaire des données](../donnees/DICTIONNAIRE.md).

## Écrans

`/intelligence`, `/intelligence/actions`, `/intelligence/actions/[id]`, `/intelligence/recommandations`, `/intelligence/reglages`

## Services

`src/lib/services/steering/assistant.ts`

## Tables

Écrites : `ai_conversations`, `integration_connections`.

Lues : `ai_messages`, `organizations`.

## Règles

- Tout fonctionne sans clé d'IA payante (règles et calculs) ; une clé reste facultative (choix du porteur du 30/11/2026).
- Lecture de document : repli sur un OCR local si l'IA n'est pas disponible.

## Tests

12 fichiers de test importent ce module, dont : `tests/unit/intelligence-actions.test.ts`, `tests/unit/intelligence-follow-up.test.ts`, `tests/unit/intelligence-rules.test.ts`, `tests/integration/assistant.test.ts`, `tests/integration/compliance.test.ts`, `tests/integration/delivery-note-ocr.test.ts`, `tests/integration/recommendations.test.ts`, `tests/integration/supplier-control.test.ts`, `tests/unit/ai-provider.test.ts`, `tests/unit/bon-unites.test.ts`, `tests/unit/delivery-note-text.test.ts`, `tests/unit/document-match.test.ts`.
