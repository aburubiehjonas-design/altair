/**
 * Fiche Google partie par partie (v0.629.1, demande de Jonas du 19/12 : « quand je modifie que la description ça ne modifie
 * pas que ça ») : chaque bouton n'envoie à Google que sa partie, même si d'autres parties diffèrent ; le formulaire ALTAIR
 * ne touche plus Google ni la description, le téléphone ou le site. Faux Google injecté, aucun appel réseau.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/account/google-account";
import { setEstablishmentLocation } from "@/lib/services/marketing/google-business";
import { makeTenant, resetTestDatabase } from "./helpers";
import {
  saveGoogleAttributesAction,
  saveGoogleSectionAction,
  saveSeoAction,
  searchGoogleCategoriesAction,
} from "@/app/(app)/referencement/actions";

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
const attrPatches: { mask: string; body: { attributes: Record<string, unknown>[] } }[] = [];
const categoryQueries: string[] = [];
const attrs = {
  name: "locations/10/attributes",
  attributes: [
    { name: "attributes/has_wi_fi", valueType: "BOOL", values: [true] },
    { name: "attributes/pay_methods", valueType: "REPEATED_ENUM", repeatedEnumValue: { setValues: ["cash"] } },
  ],
};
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
  if (u.pathname === "/v1/categories") {
    categoryQueries.push(u.searchParams.get("filter") ?? "");
    return res(200, {
      categories: [
        { name: "categories/gcid:bistro", displayName: "Bistrot" },
        { name: "categories/gcid:french_restaurant", displayName: "Restaurant français" },
      ],
    });
  }
  if (u.pathname === "/v1/attributes")
    return res(200, {
      attributeMetadata: [
        { parent: "attributes/has_wi_fi", valueType: "BOOL", displayName: "Wi-Fi", groupDisplayName: "Équipements" },
        {
          parent: "attributes/pay_methods",
          valueType: "REPEATED_ENUM",
          displayName: "Paiements",
          groupDisplayName: "Paiements",
          valueMetadata: [
            { value: "cash", displayName: "Espèces" },
            { value: "nfc", displayName: "Sans contact" },
          ],
        },
        { parent: "attributes/url_menu", valueType: "URL", displayName: "Menu", groupDisplayName: "Liens" },
        { parent: "attributes/old", valueType: "BOOL", displayName: "Ancien", deprecated: true },
      ],
    });
  if (u.pathname === "/v1/locations/10/attributes") {
    if (init.method === "GET") return res(200, attrs);
    const body = JSON.parse(init.body!) as { attributes: Record<string, unknown>[] };
    attrPatches.push({ mask: u.searchParams.get("attributeMask") ?? "", body });
    return res(200, body);
  }
  if (u.pathname === "/v1/locations/10") {
    if (init.method === "GET") return res(200, location);
    if (init.method === "PATCH") {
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
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("FicheGoogle");
  const co = await createCompany(A.ctx, { legalName: "Fiche SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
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
    getGoogleAttributes: (ctx: Parameters<typeof m.getGoogleAttributes>[0], e: string) =>
      m.getGoogleAttributes(ctx, e, db, fake, T0),
    saveGoogleAttributes: (
      ctx: Parameters<typeof m.saveGoogleAttributes>[0],
      e: string,
      v: Parameters<typeof m.saveGoogleAttributes>[2],
    ) => m.saveGoogleAttributes(ctx, e, v, db, fake, T0),
    searchGoogleCategories: (ctx: Parameters<typeof m.searchGoogleCategories>[0], e: string, q: string) =>
      m.searchGoogleCategories(ctx, e, q, db, fake, T0),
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
    expect(r.message).toMatch(/Envoyé à Google : la description, rien d.autre/);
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
    expect(patches.map((x) => x.mask)).toEqual(["regularHours", "phoneNumbers"]);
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

  it("nom, adresse, catégories, statut : refusés sans « J'ai compris », puis seule la partie part", async () => {
    current = A.ctx;
    patches.length = 0;
    const noConfirm = await saveGoogleSectionAction(IDLE, fd({ establishmentId: est, section: "title", title: "X" }));
    expect(noConfirm.status).toBe("error");
    expect(noConfirm.message).toMatch(/nouvelle vérification/);
    expect(patches).toHaveLength(0);
    const t = await saveGoogleSectionAction(
      IDLE,
      fd({ establishmentId: est, section: "title", title: "Le Bistrot d'Or", confirm: "1", description: "x" }),
    );
    expect(t.status).toBe("success");
    expect(patches.map((x) => x.mask)).toEqual(["title"]);
    expect(patches[0]!.body).toEqual({ title: "Le Bistrot d'Or" });

    const addr = await saveGoogleSectionAction(
      IDLE,
      fd({
        establishmentId: est,
        section: "address",
        confirm: "1",
        addr_line_0: "4 rue Z",
        addr_postal: "75011",
        addr_city: "Paris",
        addr_region: "FR",
      }),
    );
    expect(addr.status).toBe("success");
    expect(patches[1]).toEqual({
      mask: "storefrontAddress",
      body: {
        storefrontAddress: { regionCode: "FR", addressLines: ["4 rue Z"], postalCode: "75011", locality: "Paris" },
      },
    });

    const found = await searchGoogleCategoriesAction(est, "bistrot");
    expect(found).toMatchObject({
      ok: true,
      categories: [{ displayName: "Bistrot" }, { displayName: "Restaurant français" }],
    });
    expect(categoryQueries.at(-1)).toBe("displayName=bistrot");
    const f = fd({ establishmentId: est, section: "categories", confirm: "1", cat_primary: "categories/gcid:bistro" });
    f.append("cat_add", "categories/gcid:french_restaurant");
    expect((await saveGoogleSectionAction(IDLE, f)).status).toBe("success");
    expect(patches[2]).toEqual({
      mask: "categories",
      body: {
        categories: {
          primaryCategory: { name: "categories/gcid:bistro" },
          additionalCategories: [{ name: "categories/gcid:french_restaurant" }],
        },
      },
    });
    const bad = fd({ establishmentId: est, section: "categories", confirm: "1", cat_primary: "Bistrot" });
    expect((await saveGoogleSectionAction(IDLE, bad)).status).toBe("error");

    await saveGoogleSectionAction(
      IDLE,
      fd({ establishmentId: est, section: "openInfo", confirm: "1", open_status: "CLOSED_TEMPORARILY", open_date: "" }),
    );
    expect(patches[3]).toEqual({ mask: "openInfo", body: { openInfo: { status: "CLOSED_TEMPORARILY" } } });
    expect(patches).toHaveLength(4);
  });

  it("téléphones secondaires, horaires exceptionnels et libellés : chacun seul", async () => {
    patches.length = 0;
    await saveGoogleSectionAction(
      IDLE,
      fd({ establishmentId: est, section: "phone", phone: "01 11 22 33 44", phone_extra_0: "06 00 00 00 01" }),
    );
    expect(patches[0]).toEqual({
      mask: "phoneNumbers",
      body: { phoneNumbers: { primaryPhone: "01 11 22 33 44", additionalPhones: ["06 00 00 00 01"] } },
    });
    await saveGoogleSectionAction(
      IDLE,
      fd({
        establishmentId: est,
        section: "specialHours",
        sh_count: "3",
        sh_0_date: "2026-12-25",
        sh_0_closed: "1",
        sh_1_date: "2026-12-31",
        sh_1_o: "19:00",
        sh_1_c: "02:00",
        sh_2_date: "",
      }),
    );
    expect(patches[1]).toEqual({
      mask: "specialHours",
      body: {
        specialHours: {
          specialHourPeriods: [
            { startDate: { year: 2026, month: 12, day: 25 }, closed: true },
            {
              startDate: { year: 2026, month: 12, day: 31 },
              openTime: { hours: 19 },
              endDate: { year: 2027, month: 1, day: 1 },
              closeTime: { hours: 2 },
            },
          ],
        },
      },
    });
    await saveGoogleSectionAction(IDLE, fd({ establishmentId: est, section: "labels", labels: "Paris 11, test" }));
    expect(patches[2]).toEqual({ mask: "labels", body: { labels: ["Paris 11", "test"] } });
    // Fiche à relire à la prochaine lecture, sans toucher au reste de la connexion.
    const IC = schema.integrationConnections;
    const [ic] = await db.select().from(IC).where(eq(IC.establishmentId, est));
    expect(ic!.publicConfig).toMatchObject({
      locationName: expect.stringMatching(/locations\/10$/),
      insightsRefresh: true,
    });
    expect(patches).toHaveLength(3);
  });

  it("attributs : seuls ceux qui changent partent (masque attributeMask), un vidé est retiré", async () => {
    attrPatches.length = 0;
    const f = fd({
      establishmentId: est,
      "attrp:attributes/has_wi_fi": "1",
      "attr:attributes/has_wi_fi": "true",
      "attrp:attributes/pay_methods": "1",
      "attrp:attributes/url_menu": "1",
      "attr:attributes/url_menu": "https://bistrot.example/carte",
    });
    f.append("attr:attributes/pay_methods", "nfc");
    const r = await saveGoogleAttributesAction(IDLE, f);
    expect(r).toMatchObject({ status: "success" });
    expect(attrPatches).toHaveLength(1);
    expect(attrPatches[0]!.mask).toBe("attributes/pay_methods,attributes/url_menu");
    expect(attrPatches[0]!.body.attributes).toEqual([
      { name: "attributes/pay_methods", repeatedEnumValue: { setValues: ["nfc"], unsetValues: ["cash"] } },
      { name: "attributes/url_menu", uriValues: [{ uri: "https://bistrot.example/carte" }] },
    ]);
    const off = fd({ establishmentId: est, "attrp:attributes/has_wi_fi": "1", "attr:attributes/has_wi_fi": "" });
    await saveGoogleAttributesAction(IDLE, off);
    expect(attrPatches[1]).toEqual({
      mask: "attributes/has_wi_fi",
      body: { name: "locations/10/attributes", attributes: [] },
    });
  });

  it("attributs laissés tels qu'affichés : rien ne part, même s'ils ont changé sur Google entre-temps", async () => {
    attrPatches.length = 0;
    const f = fd({
      establishmentId: est,
      // Affiché « Non » à l'ouverture de la page, passé à « Oui » sur Google depuis.
      "attrp:attributes/has_wi_fi": "1",
      "attro:attributes/has_wi_fi": "false",
      "attr:attributes/has_wi_fi": "false",
      "attrp:attributes/pay_methods": "1",
      "attro:attributes/pay_methods": "null",
      "attrp:attributes/url_menu": "1",
      "attro:attributes/url_menu": '["http://ancien.example","https://deux.example"]',
    });
    f.append("attr:attributes/url_menu", "http://ancien.example");
    f.append("attr:attributes/url_menu", "https://deux.example");
    expect(await saveGoogleAttributesAction(IDLE, f)).toMatchObject({ status: "success" });
    expect(attrPatches).toHaveLength(0);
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
