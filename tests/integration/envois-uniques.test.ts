import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { runRetention } from "@/lib/services/compliance/retention";
import { CLE_ENVOI } from "@/lib/web/coupure-reseau";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° C12-001 : l'application tourne en deux processus ; un envoi répété servi par l'autre créait un doublon.
let A: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Envois");
});
afterAll(async () => {
  await pool.end();
});

const saisie = (cle: string | null) => {
  const f = new FormData();
  f.set("name", "Plombier");
  if (cle !== null) f.set(CLE_ENVOI, cle);
  return f;
};
type Module = typeof import("@/lib/web/une-seule-fois");
/** Une autre copie du serveur : mêmes fichiers, mémoire neuve (modules et état partagé des verrous). */
async function autreCopie(): Promise<{
  envoyer: Module["uneSeuleFois"];
  withTenant: typeof withTenant;
}> {
  const g = globalThis as unknown as Record<symbol | string, unknown>;
  const cles = [Symbol.for("altair.verrous"), Symbol.for("altair.tenant.state"), "altairPool", "altairDb"] as const;
  const avant = cles.map((c) => g[c]);
  for (const c of cles) delete g[c];
  vi.resetModules();
  const m = await import("@/lib/web/une-seule-fois");
  const t = await import("@/lib/db/tenant");
  const p = await import("@/lib/db/pool");
  await p.pool.query("SELECT 1");
  cles.forEach((c, i) => (g[c] = avant[i]));
  return { envoyer: m.uneSeuleFois, withTenant: t.withTenant };
}

describe("une seule exécution par envoi, toutes copies du serveur confondues", () => {
  it("trois envois en même temps puis un quatrième : une seule exécution, la même réponse", async () => {
    const run = vi.fn(async () => ({ status: "success", message: "Contact ajouté." }));
    const f = saisie(crypto.randomUUID());
    const envoyer = () => withTenant(A.org.id, () => uneSeuleFois(f, A.ctx.userId, run));
    const r = await Promise.all([envoyer(), envoyer(), envoyer()]);
    r.push(await envoyer());
    expect(run).toHaveBeenCalledTimes(1);
    expect(r.every((x) => x.message === "Contact ajouté.")).toBe(true);
  });

  it("un envoi répété reçu par l'autre copie du serveur ne refait rien", async () => {
    const run = vi.fn(async () => ({ status: "success", message: "ok" }));
    const f = saisie(crypto.randomUUID());
    const b = await autreCopie();
    const [x, y] = await Promise.all([
      withTenant(A.org.id, () => uneSeuleFois(f, A.ctx.userId, run)),
      b.withTenant(A.org.id, () => b.envoyer(f, A.ctx.userId, run)),
    ]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(x).toEqual(y);
  });

  it("une redirection est une réussite : le second envoi est redirigé sans refaire l'écriture", async () => {
    const run = vi.fn(async () => {
      throw Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/fiche/1;307;" });
    });
    const f = saisie(crypto.randomUUID());
    for (let i = 0; i < 2; i++)
      await expect(withTenant(A.org.id, () => uneSeuleFois(f, A.ctx.userId, run))).rejects.toMatchObject({
        digest: "NEXT_REDIRECT;push;/fiche/1;307;",
      });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("une panne laisse réessayer ; sans clé ou avec une clé invalide, l'action s'exécute normalement", async () => {
    const f = saisie(crypto.randomUUID());
    const run = vi.fn().mockRejectedValueOnce(new Error("panne")).mockResolvedValue(2);
    const envoyer = (x: FormData) => withTenant(A.org.id, () => uneSeuleFois(x, A.ctx.userId, run));
    await expect(envoyer(f)).rejects.toThrow("panne");
    await expect(envoyer(f)).resolves.toBe(2);
    await envoyer(saisie(null));
    await envoyer(saisie("pas-une-cle"));
    expect(run).toHaveBeenCalledTimes(4);
  });

  it("un refus n'est pas gardé : la même saisie renvoyée est retentée, puis la réussite est gardée", async () => {
    const run = vi
      .fn<() => Promise<{ status: string }>>()
      .mockResolvedValueOnce({ status: "error" })
      .mockResolvedValue({ status: "success" });
    const f = saisie(crypto.randomUUID());
    const envoyer = () => withTenant(A.org.id, () => uneSeuleFois(f, A.ctx.userId, run));
    expect((await envoyer()).status).toBe("error");
    expect((await envoyer()).status).toBe("success");
    expect((await envoyer()).status).toBe("success");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("un autre compte avec la même clé n'hérite pas de la réponse", async () => {
    const B = await makeTenant("Envois B");
    const f = saisie(crypto.randomUUID());
    await withTenant(A.org.id, () => uneSeuleFois(f, A.ctx.userId, async () => "A"));
    expect(await withTenant(B.org.id, () => uneSeuleFois(f, B.ctx.userId, async () => "B"))).toBe("B");
  });

  it("les réponses gardées sont effacées après 15 minutes", async () => {
    const E = schema.envoisUniques;
    expect((await db.select().from(E)).length).toBeGreaterThan(0);
    await db
      .update(E)
      .set({ createdAt: new Date(Date.now() - 16 * 60_000) })
      .where(eq(E.organizationId, A.org.id));
    await runRetention(new Date(), { hour: 3 });
    expect(await db.select().from(E).where(eq(E.organizationId, A.org.id))).toHaveLength(0);
  });

  it("un lien montré une seule fois n'est pas lisible dans la base, et le second envoi le reçoit quand même", async () => {
    vi.stubEnv("ALTAIR_ENCRYPTION_KEY", "ab".repeat(32));
    try {
      const cle = crypto.randomUUID();
      const run = vi.fn(async () => ({ status: "success", link: "https://exemple.test/bienvenue#jeton=fictif-123" }));
      const envoyer = () => withTenant(A.org.id, () => uneSeuleFois(saisie(cle), A.ctx.userId, run));
      const premier = await envoyer();
      const [garde] = await db.select().from(schema.envoisUniques).where(eq(schema.envoisUniques.cle, cle));
      expect(JSON.stringify(garde!.resultat)).not.toContain("jeton");
      expect(await envoyer()).toEqual(premier);
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
