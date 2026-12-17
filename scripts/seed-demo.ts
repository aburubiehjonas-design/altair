/**
 * Crée l'organisation de DÉMONSTRATION, isolée et marquée `is_demo = true`, avec trois comptes fictifs.
 * Le contenu (données 100 % fictives, déterministes) vient de src/lib/demo/build.ts, partagé avec le bouton « Démonstration ».
 * Refuse de s'exécuter en production.
 */
import "./env";
import { randomBytes } from "node:crypto";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import type { AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { DEMO_SLUG, assertDemoSeedAllowed } from "@/lib/demo/seed-guard";
import { populateDemoOrganization } from "@/lib/demo/build";
import { PACK_CODES } from "@/lib/modules/packs";

const SLUG = DEMO_SLUG;

async function main() {
  // Refus en production, sur une base de production, ou si l'adresse de la démo est prise par une organisation réelle (src/lib/demo/seed-guard.ts).
  if ((await assertDemoSeedAllowed(process.env, db)) === "exists") {
    console.log("L'organisation de démonstration existe déjà. Rien à faire.");
    return;
  }

  const password = process.env.DEMO_PASSWORD || `Demo-${randomBytes(6).toString("base64url")}-2026`;
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: "ALTAIR Démo", slug: SLUG, isDemo: true, modulePacks: [...PACK_CODES] })
    .returning();
  const users = {
    owner: await createUser({ email: "demo.direction@altair.local", displayName: "Direction (démo)", password }),
    manager: await createUser({ email: "demo.gerant@altair.local", displayName: "Gérant Café (démo)", password }),
    viewer: await createUser({ email: "demo.lecture@altair.local", displayName: "Lecture seule (démo)", password }),
  };
  const [mOwner] = await db
    .insert(schema.memberships)
    .values({ userId: users.owner, organizationId: org!.id, role: "owner" })
    .returning();
  const ctx: AccessContext = { userId: users.owner, organizationId: org!.id, role: "owner", establishmentIds: null };
  const { cafe } = await populateDemoOrganization(ctx, todayParis());

  const [mManager] = await db
    .insert(schema.memberships)
    .values({ userId: users.manager, organizationId: org!.id, role: "manager", allEstablishments: false })
    .returning();
  await db.insert(schema.membershipEstablishments).values({ membershipId: mManager!.id, establishmentId: cafe.id });
  await db.insert(schema.memberships).values({ userId: users.viewer, organizationId: org!.id, role: "viewer" });
  void mOwner;

  console.log("\nOrganisation de démonstration créée (données fictives isolées).");
  console.log("Pointeuse (démo) : codes 4827 (Camille), 5931 (Alex), 6042 (Lou)");
  console.log(
    "Comptes : demo.direction@altair.local (propriétaire), demo.gerant@altair.local (gérant, Café uniquement), demo.lecture@altair.local (lecture seule)",
  );
  if (!process.env.DEMO_PASSWORD)
    console.log(`Mot de passe généré (affiché une seule fois, local uniquement) : ${password}`);
}

main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e);
    await pool.end();
    process.exit(1);
  });
