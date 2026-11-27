import { config } from "dotenv";
config({ path: ".env.local" });
process.env.ALTAIR_ENV = "test";
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
