/**
 * Réinitialise le mot de passe d'un compte existant (déverrouille le compte, ferme ses sessions, trace dans l'audit).
 * Entrée : e-mail, mot de passe, puis (facultatif) nouvel e-mail du compte, une valeur par ligne (terminal ou entrée redirigée), jamais en argument.
 * Usage : pnpm db:reset-password
 */
import "./env";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { hashPassword, validatePasswordPolicy } from "@/lib/services/core/auth";
import { writeAudit } from "@/lib/services/core/audit";

async function readInput(): Promise<[string, string, string]> {
  if (!stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of stdin) chunks.push(c as Buffer);
    const [email = "", password = "", newEmail = ""] = Buffer.concat(chunks)
      .toString("utf8")
      .replace(/^﻿/, "")
      .split(/\r?\n/);
    return [email.trim(), password, newEmail.trim()];
  }
  const rl = createInterface({ input: stdin, output: stdout, terminal: true });
  const email = (await rl.question("E-mail du compte : ")).trim();
  const password = await rl.question("Nouveau mot de passe (12 caractères min.) : ");
  const newEmail = (await rl.question("Nouvel e-mail (laisser vide pour ne pas changer) : ")).trim();
  rl.close();
  return [email, password, newEmail];
}

async function main() {
  const [email, password, newEmail] = await readInput();
  if (!email) throw new Error("E-mail obligatoire.");
  if (newEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) throw new Error("Nouvel e-mail invalide.");
  const policy = validatePasswordPolicy(password);
  if (policy) throw new Error(policy);
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const [u] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(sql`lower(${schema.users.email}) = ${email.toLowerCase()}`);
    if (!u) throw new Error("Compte introuvable.");
    const changes = newEmail ? { email: newEmail.toLowerCase() } : {};
    await tx
      .update(schema.users)
      .set({ passwordHash, failedLoginCount: 0, lockedUntil: null, ...changes })
      .where(eq(schema.users.id, u.id));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, u.id));
    await writeAudit(tx, {
      organizationId: null,
      userId: u.id,
      action: "user.password_reset",
      entityType: "user",
      entityId: u.id,
      before: newEmail ? { email } : null,
      after: { via: "script", ...(newEmail ? { email: newEmail.toLowerCase() } : {}) },
    });
  });
  console.log(`Mot de passe réinitialisé pour ${newEmail || email}. Sessions ouvertes fermées.`);
}
main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e instanceof Error ? e.message : e);
    await pool.end();
    process.exit(1);
  });
