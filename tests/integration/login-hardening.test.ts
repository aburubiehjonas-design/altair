import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser, login } from "@/lib/services/core/auth";
import { resetTestDatabase } from "./helpers";

// Comptes fictifs uniquement.
const PW = "MotDePasseTest-123";
const meta = (ip: string) => ({ ip, userAgent: "vitest" });
const reasons = async (email: string, ip: string, times: number) => {
  const out: string[] = [];
  for (let i = 0; i < times; i++) {
    const r = await login(email, "Mauvais-mot-2-passe", meta(ip));
    out.push(r.ok === false ? r.reason : "ok");
  }
  return out;
};

beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("Connexion : réponses identiques et verrouillage limité à la connexion qui échoue", () => {
  it("une adresse inconnue et une adresse existante donnent exactement les mêmes réponses", async () => {
    await createUser({ email: "existe@test.local", displayName: "Existe", password: PW });
    const known = await reasons("existe@test.local", "10.0.0.1", 6);
    const unknown = await reasons("inconnue@test.local", "10.0.0.2", 6);
    expect(known).toEqual(["invalid", "invalid", "invalid", "invalid", "locked", "locked"]);
    expect(unknown).toEqual(known);
  });

  it("des échecs depuis une autre connexion ne bloquent pas le titulaire du compte", async () => {
    await createUser({ email: "titulaire@test.local", displayName: "Titulaire", password: PW });
    await reasons("titulaire@test.local", "10.0.1.1", 6);
    expect((await login("titulaire@test.local", PW, meta("10.0.1.1"))).ok).toBe(false);
    expect((await login("titulaire@test.local", PW, meta("10.0.1.2"))).ok).toBe(true);
  });

  it("un compte désactivé n'est révélé qu'avec le bon mot de passe", async () => {
    const id = await createUser({ email: "desactive@test.local", displayName: "Désactivé", password: PW });
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, id));
    const wrong = await login("desactive@test.local", "Mauvais-mot-2-passe", meta("10.0.2.1"));
    expect(wrong).toEqual({ ok: false, reason: "invalid" });
    const right = await login("desactive@test.local", PW, meta("10.0.2.1"));
    expect(right).toEqual({ ok: false, reason: "disabled" });
  });
});
