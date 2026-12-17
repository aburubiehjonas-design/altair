/**
 * Désactive la double authentification d'un compte (téléphone et codes de secours perdus).
 * Entrée : l'e-mail du compte sur l'entrée standard, jamais en argument. Ferme ses sessions et trace dans l'audit.
 * Usage : echo "email@exemple.fr" | pnpm db:disable-2fa
 */
import "./env";
import { stdin } from "node:process";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { writeAudit } from "@/lib/services/core/audit";

async function main() {
  const chunks: Buffer[] = [];
  for await (const c of stdin) chunks.push(c as Buffer);
  const email = Buffer.concat(chunks).toString("utf8").replace(/^﻿/, "").split(/\r?\n/)[0]!.trim().toLowerCase();
  if (!email) throw new Error("E-mail obligatoire.");
  await db.transaction(async (tx) => {
    const [u] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${email}`);
    if (!u) throw new Error("Compte introuvable.");
    await tx
      .update(schema.users)
      .set({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null })
      .where(eq(schema.users.id, u.id));
    await tx.delete(schema.recoveryCodes).where(eq(schema.recoveryCodes.userId, u.id));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, u.id));
    await writeAudit(tx, {
      organizationId: null,
      userId: u.id,
      action: "account.mfa_disabled_by_operator",
      entityType: "user",
      entityId: u.id,
    });
  });
  console.log("Double authentification désactivée et sessions fermées pour ce compte.");
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
