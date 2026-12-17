import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  ACCOUNT_GLOBAL_MAX_FAILURES,
  THROTTLE_MAX_FAILURES,
  clearAccountFailures,
  createUser,
  hashToken,
  login,
  tarpitDelayMs,
} from "@/lib/services/core/auth";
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
    expect(wrong).toMatchObject({ ok: false, reason: "invalid" });
    expect(Object.keys(wrong).sort()).toEqual(["ok", "reason"]);
    const right = await login("desactive@test.local", PW, meta("10.0.2.1"));
    expect(right).toEqual({ ok: false, reason: "disabled" });
  });
});

describe("Test d'intrusion du 17/12/2026 et audit S-02", () => {
  it("enlisement : rien pour une ou deux erreurs, puis 1 s, 2 s, 4 s, 8 s au plus", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 30].map(tarpitDelayMs)).toEqual([0, 0, 1000, 2000, 4000, 8000, 8000, 8000]);
  });

  it("la réponse ralentit à mesure que les échecs s'accumulent", async () => {
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await login(`lent${i}@test.local`, "Mauvais-mot-2-passe", meta("10.0.3.1"));
      delays.push(r.ok === false ? (r.delayMs ?? 0) : -1);
    }
    expect(delays).toEqual([0, 1000, 2000, 4000]);
  });

  it("changer d'identifiant ne contourne pas le blocage de l'adresse IP, essais sur compte verrouillé compris", async () => {
    await createUser({ email: "cible-ip@test.local", displayName: "Cible", password: PW });
    // 5 essais sur un identifiant (le dernier verrouille), puis on change d'identifiant.
    await reasons("autre-a@test.local", "10.0.4.1", 7);
    await reasons("autre-b@test.local", "10.0.4.1", THROTTLE_MAX_FAILURES - 7);
    const r = await login("cible-ip@test.local", PW, meta("10.0.4.1"));
    expect(r).toMatchObject({ ok: false, reason: "throttled" });
    expect(r.ok === false && r.delayMs).toBeGreaterThan(0);
  });

  it("un compte visé depuis beaucoup d'adresses IP n'accepte plus qu'un appareil connu, jusqu'au nouveau mot de passe", async () => {
    const email = "vise@test.local";
    const id = await createUser({ email, displayName: "Visé", password: PW });
    await db
      .insert(schema.knownDevices)
      .values({ userId: id, tokenHash: hashToken("appareil-connu-0123456789abcdef"), label: "Test" });
    let alerted = 0;
    for (let i = 0; i < ACCOUNT_GLOBAL_MAX_FAILURES; i++) {
      const r = await login(email, "Mauvais-mot-2-passe", meta(`10.1.${i}.1`));
      if (r.ok === false && r.alert?.accountUserId === id) alerted++;
    }
    expect(alerted).toBe(1);
    // Bon mot de passe depuis une nouvelle adresse et un appareil inconnu : refusé.
    expect(await login(email, PW, meta("10.2.0.1"))).toMatchObject({ ok: false, reason: "protected" });
    // Appareil déjà utilisé par ce compte : accepté.
    expect((await login(email, PW, { ...meta("10.2.0.2"), deviceToken: "appareil-connu-0123456789abcdef" })).ok).toBe(
      true,
    );
    // Nouveau mot de passe par le lien reçu par e-mail : compteur remis à zéro.
    await clearAccountFailures(id, db, [email]);
    expect((await login(email, PW, meta("10.2.0.3"))).ok).toBe(true);
  });

  it("le nouveau mot de passe lève aussi le verrou de l'identifiant sur l'adresse IP", async () => {
    const email = "reouvre@test.local";
    const id = await createUser({ email, displayName: "Rouvre", password: PW });
    await reasons(email, "10.3.0.1", 5);
    expect((await login(email, PW, meta("10.3.0.1"))).ok).toBe(false);
    await clearAccountFailures(id, db, [email]);
    expect((await login(email, PW, meta("10.3.0.1"))).ok).toBe(true);
  });
});
