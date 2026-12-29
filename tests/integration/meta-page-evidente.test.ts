import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  beginMetaConnect,
  disconnectMeta,
  finishMetaConnect,
  getMetaStatus,
} from "@/lib/services/marketing/social-connexion";
import type { MetaFetcher } from "@/lib/social/meta";
import { makeTenant, resetTestDatabase } from "./helpers";

// Chantier 07, tour 149 : deux restaurants, un seul avec Instagram, une même personne qui gère les deux pages. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let bistrot: string, brasserie: string;
const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
const facebook: MetaFetcher = async (url) => {
  const p = new URL(url).pathname;
  if (p.endsWith("/oauth/access_token")) return json({ access_token: "EAAU" + "u".repeat(40) });
  if (p.endsWith("/me/permissions")) return json({ data: [] });
  return json({
    data: [
      { id: "111111", name: "Bistrot", access_token: "EAAP1" + "z".repeat(40) },
      {
        id: "222222",
        name: "Brasserie",
        access_token: "EAAP2" + "z".repeat(40),
        instagram_business_account: { id: "17841400000000222", username: "brasserie" },
      },
    ],
  });
};
const relier = async (est: string) => {
  const { url, cookie } = await beginMetaConnect(A.ctx, est, null);
  const state = new URL(url).searchParams.get("state");
  return (await finishMetaConnect(A.ctx, { code: "c", state }, cookie, db, new Date(), facebook)).linked;
};

beforeAll(async () => {
  vi.stubEnv("META_APP_ID", "123456");
  vi.stubEnv("META_APP_SECRET", "secret-de-test");
  vi.stubEnv("APP_URL", "https://altair.test");
  await resetTestDatabase();
  A = await makeTenant("Deux pages", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Deux pages SAS" });
  bistrot = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  brasserie = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await pool.end();
});

describe("page Facebook choisie sans demander (C07-233)", () => {
  it("première liaison : la seule page avec Instagram, sauf si un autre restaurant l'a déjà", async () => {
    expect(await relier(brasserie)).toBe("Brasserie et @brasserie");
    expect(await relier(bistrot)).toBeNull();
    expect((await getMetaStatus(A.ctx, bistrot)).choices.map((c) => c.name)).toEqual(["Bistrot", "Brasserie"]);
  });

  it("accès refusé puis relié de nouveau : la même page, jamais celle du voisin", async () => {
    const IC = schema.integrationConnections;
    const la = and(eq(IC.establishmentId, bistrot), eq(IC.provider, "meta"));
    const [avant] = await db.select().from(IC).where(eq(IC.establishmentId, brasserie));
    await db
      .update(IC)
      .set({
        status: "error",
        lastError: "Accès Meta refusé ou expiré",
        secretEnc: avant!.secretEnc,
        publicConfig: { pageId: "111111", pageName: "Bistrot", igUserId: null, igUsername: null },
      })
      .where(la);
    expect(await relier(bistrot)).toBe("Bistrot");
    expect(await getMetaStatus(A.ctx, bistrot)).toMatchObject({ state: "connected", pageId: "111111" });
  });

  it("page en service reliée de nouveau : la personne choisit ; déconnectée, l'ancienne page n'est plus reprise", async () => {
    expect(await relier(bistrot)).toBeNull();
    await disconnectMeta(A.ctx, bistrot);
    await disconnectMeta(A.ctx, brasserie);
    expect(await relier(bistrot)).toBe("Brasserie et @brasserie");
  });

  it("C07-236 : code Facebook déjà utilisé, message en français", async () => {
    const { url, cookie } = await beginMetaConnect(A.ctx, bistrot, null);
    const state = new URL(url).searchParams.get("state");
    const refuse: MetaFetcher = async () =>
      new Response(
        JSON.stringify({
          error: { message: "This authorization code has been used.", code: 100, error_subcode: 36009 },
        }),
        { status: 400 },
      );
    await expect(finishMetaConnect(A.ctx, { code: "c", state }, cookie, db, new Date(), refuse)).rejects.toThrow(
      "Facebook n'a pas confirmé la connexion : relancez-la.",
    );
  });
});
