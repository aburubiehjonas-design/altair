import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { login } from "@/lib/services/core/auth";
import { changeLogin, getSecurityStatus } from "@/lib/services/account/account";
import { listMembers, removeMember } from "@/lib/services/account/members";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.303 : changer son e-mail et son nom d'utilisateur (sans lien de validation), se connecter avec l'un ou l'autre ;
// supprimer un membre jamais soi-même ni le propriétaire.
const meta = { ip: null, userAgent: "vitest" };
const PW = "MotDePasseTest-123";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const emailOf = async (id: string) => (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0]!.email;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Identifiant");
  B = await makeTenant("Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("Identifiant de connexion", () => {
  it("redemande le mot de passe, refuse un e-mail ou un nom déjà pris, puis connecte par e-mail ou nom d'utilisateur", async () => {
    const other = await emailOf(B.userId);
    await expect(
      changeLogin(A.userId, { current: "faux", email: "nouveau@test.local", username: "" }, meta),
    ).rejects.toThrow(/actuel incorrect/);
    await expect(changeLogin(A.userId, { current: PW, email: "pas-un-email", username: "" }, meta)).rejects.toThrow(
      /e-mail incomplète ou mal écrite/i,
    );
    await expect(
      changeLogin(A.userId, { current: PW, email: other.toUpperCase(), username: "" }, meta),
    ).rejects.toThrow(/déjà utilisée/);
    await expect(
      changeLogin(A.userId, { current: PW, email: "nouveau@test.local", username: "a b" }, meta),
    ).rejects.toThrow(/Nom d'utilisateur/);
    await expect(
      changeLogin(A.userId, { current: PW, email: "nouveau@test.local", username: "jo@nas" }, meta),
    ).rejects.toThrow(/Nom d'utilisateur/);
    await changeLogin(B.userId, { current: PW, email: other, username: "voisin" }, meta);
    await expect(
      changeLogin(A.userId, { current: PW, email: "nouveau@test.local", username: "Voisin" }, meta),
    ).rejects.toThrow(/déjà pris/);

    const r = await changeLogin(A.userId, { current: PW, email: " Nouveau@Test.local ", username: "Jonas" }, meta);
    expect(r).toMatchObject({ emailChanged: true, usernameChanged: true });
    const st = await getSecurityStatus(A.userId);
    expect(st.email).toBe("nouveau@test.local");
    expect(st.username).toBe("jonas");
    await expect(
      changeLogin(A.userId, { current: PW, email: "nouveau@test.local", username: "jonas" }, meta),
    ).rejects.toThrow(/Rien à changer/);

    expect((await login("nouveau@test.local", PW, meta)).ok).toBe(true);
    expect((await login("JONAS", PW, meta)).ok).toBe(true);
    expect((await login("jonas", "mauvais", meta)).ok).toBe(false);
    expect((await login("inconnu", PW, meta)).ok).toBe(false);

    // Nom d'utilisateur retiré : connexion par e-mail seulement.
    await changeLogin(A.userId, { current: PW, email: "nouveau@test.local", username: "" }, meta);
    expect((await login("jonas", PW, meta)).ok).toBe(false);
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.userId, A.userId));
    expect(audit.filter((a) => a.action === "account.login_changed")).toHaveLength(2);
  });
});

describe("Supprimer un membre", () => {
  it("le propriétaire ne peut pas se supprimer lui-même et n'apparaît pas comme supprimable", async () => {
    const me = (await listMembers(A.ctx)).find((m) => m.self)!;
    expect(me.editable).toBe(false);
    await expect(removeMember(A.ctx, me.id)).rejects.toThrow(/propre accès/);
  });
});

it("C07-080 : e-mail changé ailleurs, un ancien onglet qui ne change que le nom ne le remet pas", async () => {
  const C = await makeTenant("Deux onglets");
  const ancien = await emailOf(C.userId);
  await changeLogin(C.userId, { current: PW, email: "neuf@test.local", username: "" }, meta);
  const r = await changeLogin(
    C.userId,
    { current: PW, email: ancien, username: "deux.onglets" },
    meta,
    undefined,
    new Set(["email"]),
  );
  expect(r).toMatchObject({ emailChanged: false, usernameChanged: true });
  expect(await getSecurityStatus(C.userId)).toMatchObject({ email: "neuf@test.local", username: "deux.onglets" });
});
