/**
 * Garde-fous du seed de démonstration (scripts/seed-demo.ts).
 * Les données fictives n'existent que dans une organisation `is_demo = true` créée par ce script :
 * jamais en production, jamais dans une organisation réelle.
 */
import { eq } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";

export const DEMO_SLUG = "altair-demo";

export class DemoSeedRefused extends Error {}

/** Nom de la base visée par une URL PostgreSQL (null si l'URL est illisible). */
export function databaseName(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, "")) || null;
  } catch {
    return null;
  }
}

/**
 * Raison du refus liée à l'environnement, ou null si le seed peut tourner.
 * Refus : ALTAIR_ENV ou NODE_ENV « production » (images Docker, VPS), ou base dont le nom contient « prod » (altair_prod en production).
 */
export function demoSeedEnvRefusal(env: Record<string, string | undefined>): string | null {
  if (env.ALTAIR_ENV === "production" || env.NODE_ENV === "production")
    return "Seed de démonstration interdit en production.";
  const name = databaseName(env.DATABASE_URL);
  if (name && /prod/i.test(name)) return `Seed de démonstration interdit sur une base de production (« ${name} »).`;
  return null;
}

/**
 * Vérifie la base visée : « create » si l'organisation de démonstration n'existe pas, « exists » si elle existe déjà (marquée is_demo).
 * Refus si l'adresse de la démonstration est prise par une organisation réelle (is_demo = false) : rien n'y serait écrit.
 */
export async function demoSeedTarget(dbx: DB): Promise<"create" | "exists"> {
  const [org] = await dbx
    .select({ id: schema.organizations.id, isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.slug, DEMO_SLUG));
  if (!org) return "create";
  if (!org.isDemo)
    throw new DemoSeedRefused(
      `L'organisation « ${DEMO_SLUG} » existe mais n'est pas une démonstration (is_demo = false) : seed refusé.`,
    );
  return "exists";
}

/** Contrôle complet, à appeler avant toute écriture du seed. */
export async function assertDemoSeedAllowed(
  env: Record<string, string | undefined>,
  dbx: DB,
): Promise<"create" | "exists"> {
  const refusal = demoSeedEnvRefusal(env);
  if (refusal) throw new DemoSeedRefused(refusal);
  return demoSeedTarget(dbx);
}
