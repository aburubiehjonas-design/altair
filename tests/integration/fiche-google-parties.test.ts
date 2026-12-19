/**
 * Fiche Google partie par partie (v0.623.3, demande de Jonas du 19/12 : « quand je modifie que la description ça ne modifie
 * pas que ça ») : chaque bouton n'envoie à Google que sa partie, même si d'autres parties diffèrent ; le formulaire ALTAIR
 * ne touche plus Google ni la description, le téléphone ou le site. Faux Google injecté, aucun appel réseau.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/account/google-account";
import { setEstablishmentLocation } from "@/lib/services/marketing/google-business";
import { getGoogleFicheEdit, saveGoogleFiche } from "@/lib/services/marketing/google-fiche-edit";
import { makeTenant, resetTestDatabase } from "./helpers";
import { saveGoogleSectionAction, saveSeoAction } from "@/app/(app)/referencement/actions";

process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const SCOPE = "https://www.googleapis.com/auth/business.manage";
const ACCESS = "ya29.access-token-SECRET";
const location: Record<string, unknown> = {
  title: "Le Bistrot",
  storefrontAddress: { addressLines: ["2 rue Y"], postalCode: "75002", locality: "Paris" },
  profile: { description: "Ancienne description" },
  phoneNumbers: { primaryPhone: "01 00 00 00 00" },
  websiteUri: "https://bistrot.example",
  regularHours: {
    periods: [{ openDay: "MONDAY", openTime: { hours: 12 }, closeDay: "MONDAY", closeTime: { hours: 14 } }],
  },
};
const patches: { mask: string; body: Record<string, unknown> }[] = [];
let refuse = false;
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const fake: GoogleFetcher = async (url, init) => {
  const u = new URL(url);
  if (u.host === "oauth2.googleapis.com" && u.pathname === "/token")
    return res(200, {
      access_token: ACCESS,
      expires_in: 3600,
      refresh_token: "1//refresh-SECRET",
      scope: `openid email profile ${SCOPE}`,
    });
  if (init.headers.Authorization !== `Bearer ${ACCESS}`) return res(401, {});
  if (u.host === "openidconnect.googleapis.com")
    return res(200, { email: "fiche@gmail.com", email_verified: true, name: "Fiche" });
  if (u.pathname === "/v1/accounts") return res(200, { accounts: [{ name: "accounts/1" }] });
  if (u.pathname === "/v1/accounts/1/locations")
    return res(200, { locations: [{ name: "locations/10", title: "Le Bistrot" }] });
  if (u.pathname === "/v1/locations/10") {
    if (init.method === "GET") return res(200, location);
    if (init.method === "PATCH") {
      if (refuse) return res(400, { error: { status: "INVALID_ARGUMENT", message: "Invalid phone" } });
      const body = JSON.parse(init.body!) as Record<string, unknown>;
      patches.push({ mask: u.searchParams.get("updateMask") ?? "", body });
      Object.assign(location, body);
      return res(200, location);
    }
  }
  return res(404, {});
};
const http: HttpFetcher = async (url, init) => {
  const r = await fake(url, {
    method: (init?.method ?? "GET") as "GET" | "POST",
    headers: init?.headers ?? {},
    body: init?.body,
  });
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    json: async () => JSON.parse(await r.text()) as unknown,
  };
};
const T0 = new Date("2026-12-10T16:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string, est2: string;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("FicheGoogle");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Fiche SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans fiche" })).id;
  const { url, cookie } = beginGoogleConnect(A.ctx, T0);
  await finishGoogleConnect(
    A.ctx,
    { code: "code-ok", state: new URL(url).searchParams.get("state") },
    cookie,
    db,
    http,
    T0,
  );
  await setEstablishmentLocation(A.ctx, est, "accounts/1/locations/10", T0, db, fake);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.end();
});

let current: import("@/lib/auth/permissions").AccessContext;
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: current }) }));
vi.mock("@/lib/services/marketing/google-fiche-edit", async (orig) => {
  const m = await orig<typeof import("@/lib/services/marketing/google-fiche-edit")>();
  return {
    ...m,
    saveGoogleFiche: (
      ctx: Parameters<typeof m.saveGoogleFiche>[0],
      e: string,
      ch: Parameters<typeof m.saveGoogleFiche>[2],
    ) => m.saveGoogleFiche(ctx, e, ch, db, fake, T0),
  };
});

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const IDLE = { status: "idle" as const, message: null };

describe("fiche Google partie par partie", () => {
  it("la description seule part chez Google, même si téléphone, site et horaires du formulaire différaient avant", async () => {
    current = A.ctx;
    patches.length = 0;
    const r = await saveGoogleSectionAction(
      IDLE,
      fd({
        establishmentId: est,
        section: "description",
        description: "Seulement la description",
        phone: "09 99 99 99 99",
      }),
    );
    expect(r.status).toBe("success");
    expect(r.message).toMatch(/Seulement la description envoyé/);
    expect(patches).toHaveLength(1);
    expect(patches[0]!.mask).toBe("profile.description");
    expect(Object.keys(patches[0]!.body)).toEqual(["profile"]);
    const [p] = await db.select().from(schema.seoProfiles).where(eq(schema.seoProfiles.establishmentId, est));
    expect(p!.description).toBe("Seulement la description");
    expect(p!.phone).toBeNull();
  });

  it("les horaires seuls, puis le téléphone seul ; rien de changé = rien envoyé ; partie inconnue refusée", async () => {
    patches.length = 0;
    const r = await saveGoogleSectionAction(
      IDLE,
      fd({
        establishmentId: est,
        section: "hours",
        h_MONDAY_0_o: "12:00",
        h_MONDAY_0_c: "14:30",
        description: "autre",
      }),
    );
    expect(r.status).toBe("success");
    expect(patches.map((x) => x.mask)).toEqual(["regularHours"]);
    await saveGoogleSectionAction(IDLE, fd({ establishmentId: est, section: "phone", phone: "01 11 22 33 44" }));
    expect(patches.map((x) => x.mask)).toEqual(["regularHours", "phoneNumbers.primaryPhone"]);
    const same = await saveGoogleSectionAction(
      IDLE,
      fd({ establishmentId: est, section: "phone", phone: "01 11 22 33 44" }),
    );
    expect(same.message).toMatch(/Rien n'avait changé/);
    expect(patches).toHaveLength(2);
    expect((await saveGoogleSectionAction(IDLE, fd({ establishmentId: est, section: "title" }))).status).toBe("error");
  });

  it("le formulaire ALTAIR n'envoie rien à Google et garde description, téléphone et site", async () => {
    patches.length = 0;
    const r = await saveSeoAction(
      IDLE,
      fd({
        establishmentId: est,
        googleOwned: "1",
        cuisines: "française",
        priceRange: "",
        email: "",
        menuUrl: "",
        keywords: "",
      }),
    );
    expect(r).toMatchObject({ status: "success" });
    expect(patches).toHaveLength(0);
    const [p] = await db.select().from(schema.seoProfiles).where(eq(schema.seoProfiles.establishmentId, est));
    expect(p!.description).toBe("Seulement la description");
    expect(p!.phone).not.toBeNull();
    expect(p!.cuisines).toEqual(["française"]);
  });

  it("lecture seule : refusé, rien envoyé", async () => {
    current = { ...A.ctx, role: "viewer" };
    patches.length = 0;
    const r = await saveGoogleSectionAction(
      IDLE,
      fd({ establishmentId: est, section: "description", description: "x" }),
    );
    expect(r.status).toBe("error");
    expect(patches).toHaveLength(0);
  });
});
