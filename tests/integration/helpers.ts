import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { pool, db, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/auth";
import type { AccessContext, Role } from "@/lib/auth/permissions";

export async function resetTestDatabase() {
  if (!process.env.DATABASE_URL?.includes("test")) throw new Error("Refus : la base de test doit contenir « test » dans son nom.");
  await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
}

let n = 0;
export async function makeTenant(name: string, role: Role = "owner") {
  n++;
  const userId = await createUser({ email: `${name.toLowerCase()}-${n}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  const [org] = await db.insert(schema.organizations).values({ name, slug: `${name.toLowerCase()}-${n}` }).returning();
  await db.insert(schema.memberships).values({ userId, organizationId: org!.id, role });
  await db.update(schema.users).set({ createdByOrganizationId: org!.id }).where(eq(schema.users.id, userId));
  const ctx: AccessContext = { userId, organizationId: org!.id, role, establishmentIds: null };
  return { ctx, org: org!, userId };
}
