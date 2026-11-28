import { config } from "dotenv";
config({ path: ".env.local" });
process.env.ALTAIR_ENV = "test";
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// Clé de chiffrement propre aux tests (jamais utilisée hors tests).
process.env.ALTAIR_ENCRYPTION_KEY ??= "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
