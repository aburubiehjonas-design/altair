import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { tellTeam } from "@/lib/services/platform/team-notice";
import { getPreferences } from "@/lib/services/core/notification-preferences";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Prévenir l'équipe ALTAIR d'un événement chez un client (C14-218). */
let P: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
const told = () =>
  db
    .select({
      kind: schema.notifications.kind,
      title: schema.notifications.title,
      body: schema.notifications.body,
      href: schema.notifications.href,
      userId: schema.notifications.userId,
    })
    .from(schema.notifications)
    .where(like(schema.notifications.kind, "client_%"));

beforeAll(async () => {
  await resetTestDatabase();
  P = await makeTenant("Plateforme");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
  R = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("équipe ALTAIR prévenue", () => {
  it("sans administrateur, rien ne part et rien n'échoue", async () => {
    await tellTeam(R.org.id, { kind: "client_inscrit", what: "vient de s'inscrire" });
    expect(await told()).toEqual([]);
    await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, P.userId));
  });

  it("l'administrateur seulement, depuis le compte du restaurant, sans e-mail ; jamais pour un compte d'essai", async () => {
    await withTenant(R.org.id, () =>
      tellTeam(R.org.id, { kind: "client_fermeture", what: "demande la fermeture de son compte", body: "Le 12." }),
    );
    await tellTeam(P.org.id, { kind: "client_inscrit", what: "vient de s'inscrire" });
    await tellTeam(crypto.randomUUID(), { kind: "client_inscrit", what: "vient de s'inscrire" });
    expect(await told()).toEqual([
      {
        kind: "client_fermeture",
        title: "Bistrot demande la fermeture de son compte",
        body: "Le 12.",
        href: `/plateforme/${R.org.id}`,
        userId: P.userId,
      },
    ]);
    expect(await db.select().from(schema.emailOutbox)).toEqual([]);
  });

  it("le sujet se règle chez l'administrateur ALTAIR ; un restaurant ne le voit pas (C14-222)", async () => {
    const hidden = async (t: typeof P) =>
      !!(await getPreferences(t.ctx)).categories.find((c) => c.code === "entraide")!.retired;
    expect(await hidden(P)).toBe(false);
    expect(await hidden(R)).toBe(true);
  });

  it("un avertissement impossible n'arrête jamais le geste du client", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      tellTeam("pas-un-identifiant", { kind: "client_inscrit", what: "vient de s'inscrire" }),
    ).resolves.toBeUndefined();
    expect(quiet).toHaveBeenCalledOnce();
    quiet.mockRestore();
  });
});
