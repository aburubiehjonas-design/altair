// Doit être importé en premier : charge .env.local avant tout module qui lit process.env.
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ quiet: true });
