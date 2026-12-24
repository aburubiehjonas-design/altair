/**
 * Référencement › Fiche publique reliée à Google (v0.304) : lecture en direct, envoi des seuls champs modifiés, audit,
 * démonstration et droits. Google n'est JAMAIS appelé : faux Google injecté.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { fichePart } from "@/lib/google/fiche-edit";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/account/google-account";
import { setEstablishmentLocation } from "@/lib/services/marketing/google-business";
import { getGoogleFicheEdit, saveGoogleFiche } from "@/lib/services/marketing/google-fiche-edit";
import { makeTenant, resetTestDatabase } from "./helpers";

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

describe("fiche publique reliée à la fiche Google", () => {
  it("lit la fiche en direct ; établissement sans fiche : non relié ; autre organisation refusée", async () => {
    const r = await getGoogleFicheEdit(A.ctx, est, db, fake, T0);
    expect(r).toMatchObject({
      linked: true,
      error: null,
      fiche: { description: "Ancienne description", phone: "01 00 00 00 00", address: "2 rue Y, 75002 Paris" },
    });
    expect(await getGoogleFicheEdit(A.ctx, est2, db, fake, T0)).toEqual({ linked: false });
    await expect(getGoogleFicheEdit(B.ctx, est, db, fake, T0)).rejects.toThrow();
  });

  it("enregistrer : seuls les champs modifiés partent chez Google, audit avant/après ; rien de changé = aucun envoi", async () => {
    const cur = await getGoogleFicheEdit(A.ctx, est, db, fake, T0);
    if (!cur.linked || !cur.fiche) throw new Error("fiche attendue");
    const r = await saveGoogleFiche(
      A.ctx,
      est,
      {
        description: "Nouvelle description",
        phone: "01 00 00 00 00",
        website: "https://bistrot.example",
        hours: { ...cur.fiche.hours, FRIDAY: [{ open: "19:00", close: "01:00" }] },
      },
      db,
      fake,
      T0,
    );
    expect(r.sent).toEqual(["profile.description", "regularHours"]);
    expect(patches).toHaveLength(1);
    expect(patches[0]!.mask).toBe("profile.description,regularHours");
    expect((patches[0]!.body.regularHours as { periods: unknown[] }).periods).toContainEqual({
      openDay: "FRIDAY",
      openTime: { hours: 19 },
      closeDay: "SATURDAY",
      closeTime: { hours: 1 },
    });
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "google.fiche_update"),
        ),
      );
    expect(a!.before).toMatchObject({ description: "Ancienne description" });
    expect(a!.after).toMatchObject({
      description: "Nouvelle description",
      updateMask: ["profile.description", "regularHours"],
    });
    // Deuxième enregistrement identique : relu chez Google, rien n'est envoyé.
    const again = await getGoogleFicheEdit(A.ctx, est, db, fake, T0);
    if (!again.linked || !again.fiche) throw new Error("fiche attendue");
    expect(
      (
        await saveGoogleFiche(
          A.ctx,
          est,
          { description: again.fiche.description, hours: again.fiche.hours },
          db,
          fake,
          T0,
        )
      ).sent,
    ).toEqual([]);
    expect(patches).toHaveLength(1);
  });

  it("partie changée sur Google pendant que la page était ouverte : rien n'est écrasé", async () => {
    const shown = await getGoogleFicheEdit(A.ctx, est, db, fake, T0);
    if (!shown.linked || !shown.fiche) throw new Error("fiche attendue");
    const before = patches.length,
      phones = location.phoneNumbers;
    const seen = { section: "phone", value: fichePart(shown.fiche, "phone")! };
    location.phoneNumbers = { primaryPhone: "01 77 77 77 77" };
    try {
      await expect(saveGoogleFiche(A.ctx, est, { phone: "01 22 22 22 22" }, db, fake, T0, seen)).rejects.toThrow(
        /a changé sur Google/,
      );
      expect(patches).toHaveLength(before);
      // Déjà la valeur voulue sur Google : rien à envoyer, aucune erreur.
      expect((await saveGoogleFiche(A.ctx, est, { phone: "01 77 77 77 77" }, db, fake, T0, seen)).sent).toEqual([]);
    } finally {
      location.phoneNumbers = phones;
    }
  });

  it("Google refuse : erreur lisible, rien d'audité ; lecture seule refusée ; sans fiche reliée refusé", async () => {
    refuse = true;
    await expect(saveGoogleFiche(A.ctx, est, { phone: "abc" }, db, fake, T0)).rejects.toThrow();
    refuse = false;
    expect(
      (
        await db
          .select()
          .from(schema.auditLog)
          .where(
            and(
              eq(schema.auditLog.organizationId, A.ctx.organizationId),
              eq(schema.auditLog.action, "google.fiche_update"),
            ),
          )
      ).length,
    ).toBe(1);
    await expect(
      saveGoogleFiche({ ...A.ctx, role: "viewer" }, est, { phone: "01 11 11 11 11" }, db, fake, T0),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(saveGoogleFiche(A.ctx, est2, { phone: "01 11 11 11 11" }, db, fake, T0)).rejects.toThrow(
      /Aucune fiche Google/,
    );
  });

  it("démonstration : jamais d'appel à Google", async () => {
    await db
      .update(schema.organizations)
      .set({ isDemo: true })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
    expect(await getGoogleFicheEdit(A.ctx, est, db, fake, T0)).toEqual({ linked: false });
    await expect(saveGoogleFiche(A.ctx, est, { phone: "01 11 11 11 11" }, db, fake, T0)).rejects.toThrow(
      /démonstration/,
    );
    await db
      .update(schema.organizations)
      .set({ isDemo: false })
      .where(eq(schema.organizations.id, A.ctx.organizationId));
  });
});
