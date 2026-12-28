import { AsyncLocalStorage } from "node:async_hooks";
import { config } from "dotenv";
// Comme le serveur Next.js au démarrage : sa mémoire de requête (cookies(), headers(), isolation SEC-001) repose dessus.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
config({ path: ".env.local" });
process.env.ALTAIR_ENV = "test";
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// PostgreSQL comme en production (`jit=off`, deploy/docker-compose.prod.yml) : la compilation des grosses requêtes rendait le
// règlement des alertes sept fois plus lent, jusqu'à dépasser les 20 s d'un essai quand la machine de la CI est chargée.
process.env.PGOPTIONS ??= "-c jit=off";
// Clé de chiffrement propre aux tests (jamais utilisée hors tests).
process.env.ALTAIR_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
// Aucun envoi réel d'e-mail pendant les tests.
process.env.ALTAIR_MAIL_TRANSPORT = "log";
// Aucune requête vers Pennylane pendant les tests.
process.env.ALTAIR_PENNYLANE_TRANSPORT = "mock";
process.env.ALTAIR_AI_TRANSPORT = "mock";
process.env.ALTAIR_OCR_TRANSPORT = "mock";
// Aucune requête vers Meta (Instagram, Facebook) pendant les tests.
process.env.ALTAIR_META_TRANSPORT = "mock";
process.env.ALTAIR_GMAIL_TRANSPORT = "mock";
process.env.ALTAIR_BOOKING_PARTNERS_TRANSPORT = "mock";
// Aucune lecture du site du Club des restaurants pendant les tests (exemple fictif).
process.env.ALTAIR_CLUB_TRANSPORT = "mock";
// Aucune notification push réelle pendant les tests.
process.env.ALTAIR_PUSH_TRANSPORT = "log";
// Les tests tournent à toute heure : le silence de la nuit (23 h – 7 h) n'est actif que dans son propre test.
process.env.ALTAIR_PUSH_NIGHT = "off";
// Aucune requête vers l'annuaire de l'administration (inspection du travail, santé au travail) pendant les tests.
process.env.ALTAIR_PUBLIC_DIRECTORY_TRANSPORT = "mock";
// Offre payante masquée en ligne (src/lib/billing/switch.ts) : visible ici, pour que le module reste vérifié. L'état masqué a son propre test.
process.env.ALTAIR_OFFRE_PAYANTE = "1";
