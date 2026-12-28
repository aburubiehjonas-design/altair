/**
 * Marketing › Réservations Google + WhatsApp (v0.447) : accords pris en réservant, bouton « Réserver » posé sur la fiche
 * Google (faux Google), réservations à venir, WhatsApp (numéro, connexion, file plafonnée, envoi, déconnexion), droits et
 * isolation. Ni Google ni Meta ne sont JAMAIS appelés : faux serveurs injectés.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { GoogleFetcher } from "@/lib/google/business";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { beginGoogleConnect, finishGoogleConnect, type HttpFetcher } from "@/lib/services/account/google-account";
import { setEstablishmentLocation } from "@/lib/services/marketing/google-business";
import {
  closeDays,
  createDefaultServices,
  listServices,
  saveService,
} from "@/lib/services/reservations/reservations-services";
import { publicBook, publicBookingPage, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { getGoogleButton, placeGoogleButton, removeGoogleButton } from "@/lib/services/marketing/google-booking-button";
import { bookingClients, upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { getWhatsapp, saveContactPhone } from "@/lib/services/marketing/whatsapp";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";
process.env.APP_URL = "https://altair.test";

const ORIGIN = "https://altair.test";
const SCOPE = "https://www.googleapis.com/auth/business.manage";
const ACCESS = "ya29.access-token-SECRET";
const res = (status: number, body: unknown): Awaited<ReturnType<GoogleFetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
let links: Record<string, unknown>[] = [
  {
    name: "locations/10/placeActionLinks/autre",
    uri: "https://plateforme.example/resa",
    placeActionType: "DINING_RESERVATION",
    providerType: "AGGREGATOR_3P",
    isEditable: false,
  },
];
const gCalls: string[] = [];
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
  if (u.pathname === "/v1/locations/10") return res(200, { title: "Le Bistrot" });
  if (u.host === "mybusinessplaceactions.googleapis.com") {
    gCalls.push(`${init.method} ${u.pathname}`);
    if (u.pathname === "/v1/locations/10/placeActionLinks" && init.method === "GET")
      return res(200, { placeActionLinks: links });
    if (u.pathname === "/v1/locations/10/placeActionLinks" && init.method === "POST") {
      const b = JSON.parse(init.body!) as Record<string, unknown>;
      const l = { ...b, name: "locations/10/placeActionLinks/altair", providerType: "MERCHANT", isEditable: true };
      links = [...links, l];
      return res(200, l);
    }
    if (init.method === "DELETE") {
      const seen = links.some((l) => u.pathname === `/v1/${l.name}`);
      links = links.filter((l) => u.pathname !== `/v1/${l.name}`);
      return seen ? res(200, {}) : res(404, {});
    }
    if (u.pathname === "/v1/locations/10/placeActionLinks/altair" && init.method === "PATCH") {
      const b = JSON.parse(init.body!) as Record<string, unknown>;
      links = links.map((l) => (l.name === "locations/10/placeActionLinks/altair" ? { ...l, ...b } : l));
      return res(
        200,
        links.find((l) => l.name === "locations/10/placeActionLinks/altair"),
      );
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

const T0 = new Date("2026-12-14T10:00:00Z");
const META = { ip: "198.51.100.9", userAgent: "vitest" };
let A: Awaited<ReturnType<typeof makeTenant>>,
  B: Awaited<ReturnType<typeof makeTenant>>,
  est: string,
  est2: string,
  token: string;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Appel réseau réel interdit dans les tests");
  });
  await resetTestDatabase();
  A = await makeTenant("ResaGoogle", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Resa SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans fiche" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 500 });
  token = (
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: false,
      maxCovers: 8,
      autoConfirm: true,
      leadMinutes: 60,
      days: 30,
      message: "",
    })
  ).onlineToken!;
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

describe("bouton « Réserver » de la fiche Google", () => {
  it("page fermée : pose refusée sans appel ; fiche non reliée ; autre organisation et droits refusés", async () => {
    await expect(placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).rejects.toThrow(/Ouvrez d'abord/);
    expect(gCalls.filter((c) => !c.startsWith("GET"))).toEqual([]);
    expect(await getGoogleButton(A.ctx, est2, ORIGIN, db, fake, T0)).toEqual({ google: "non_relie", pageOpen: false });
    await expect(placeGoogleButton(A.ctx, est2, ORIGIN, db, fake, T0)).rejects.toThrow(/Reliez d'abord/);
    await expect(getGoogleButton(B.ctx, est, ORIGIN, db, fake, T0)).rejects.toThrow();
    await expect(placeGoogleButton({ ...A.ctx, role: "chef" }, est, ORIGIN, db, fake, T0)).rejects.toThrow(
      PermissionDeniedError,
    );
  });

  it("page ouverte : crée le lien préféré, audit ; reposer = aucun envoi ; lien modifié chez Google = remis", async () => {
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 8,
      autoConfirm: true,
      leadMinutes: 60,
      days: 30,
      message: "",
    });
    const before = await getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0);
    expect(before).toMatchObject({
      google: "relie",
      pageOpen: true,
      placed: false,
      ours: `${ORIGIN}/reserver/${token}/bouton/google`,
    });
    expect(before.google === "relie" && before.links[0]).toMatchObject({
      provider: "plateforme",
      uri: "https://plateforme.example/resa",
    });
    const r = await placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0);
    expect(r.action).toBe("create");
    expect(links.at(-1)).toMatchObject({
      uri: `${ORIGIN}/reserver/${token}/bouton/google`,
      placeActionType: "DINING_RESERVATION",
      isPreferred: true,
    });
    const [bc] = await db.select().from(schema.bookingChannels).where(eq(schema.bookingChannels.establishmentId, est));
    expect(bc!.googleLinkName).toBe("locations/10/placeActionLinks/altair");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "google.booking_button"),
        ),
      );
    expect(audit).toHaveLength(1);
    expect(await getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).toMatchObject({ placed: true });

    const writes = gCalls.filter((c) => !c.startsWith("GET")).length;
    // Nouvel appui une heure plus tard : rien à faire, « posé le… » garde sa vraie date (C21-128).
    const later = new Date(T0.getTime() + 3_600_000);
    expect((await placeGoogleButton(A.ctx, est, ORIGIN, db, fake, later)).action).toBe("ok");
    expect(await getGoogleButton(A.ctx, est, ORIGIN, db, fake, later)).toMatchObject({ placedAt: T0 });
    expect(gCalls.filter((c) => !c.startsWith("GET")).length).toBe(writes);

    links = links.map((l) =>
      l.name === "locations/10/placeActionLinks/altair" ? { ...l, uri: "https://ancien.example" } : l,
    );
    expect((await placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).action).toBe("update");
    expect(gCalls.at(-1)).toBe("PATCH /v1/locations/10/placeActionLinks/altair");
    expect(await getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).toMatchObject({ placed: true });
  });

  it("double appui : le lien créé par le premier est repris ; lien désactivé et verrouillé chez Google : dit clairement", async () => {
    const before = links;
    links = links.filter((l) => l.name !== "locations/10/placeActionLinks/altair");
    const twice: GoogleFetcher = async (url, init) => {
      const r = await fake(url, init);
      return init.method === "POST" && url.includes("placeActionLinks") ? res(409, {}) : r;
    };
    expect((await placeGoogleButton(A.ctx, est, ORIGIN, db, twice, T0)).link.name).toBe(
      "locations/10/placeActionLinks/altair",
    );
    links = links.map((l) =>
      l.name === "locations/10/placeActionLinks/altair" ? { ...l, isDisabled: true, isEditable: false } : l,
    );
    await expect(placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).rejects.toThrow(/désactivé sur Google/);
    links = before;
  });

  it("bouton posé : la page dit où il mène vraiment (page fermée, autre plateforme choisie)", async () => {
    const online = (enabled: boolean) =>
      saveOnlineSettings(A.ctx, {
        establishmentId: est,
        enabled,
        maxCovers: 8,
        autoConfirm: true,
        leadMinutes: 60,
        days: 30,
        message: "",
      });
    const state = () => getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0);
    const target = (googleTarget: string, theforkUrl: string | null) =>
      db
        .update(schema.bookingChannels)
        .set({ googleTarget, theforkUrl })
        .where(eq(schema.bookingChannels.establishmentId, est));
    expect(await state()).toMatchObject({ placed: true, leadsTo: "altair" });
    try {
      await target("thefork", "https://www.thefork.fr/restaurant/essai-r1");
      expect(await state()).toMatchObject({ placed: true, leadsTo: "thefork" });
      await target("altair", null);
      await online(false);
      expect(await state()).toMatchObject({ placed: true, leadsTo: null });
    } finally {
      await target("altair", null);
      await online(true);
    }
  });

  it("retirer le bouton : seul le lien d'ALTAIR part, un second appui le dit, et il se remet (tour 131)", async () => {
    const retire = (ctx = A.ctx) => removeGoogleButton(ctx, est, ORIGIN, db, fake, T0);
    await expect(retire({ ...A.ctx, role: "chef" })).rejects.toThrow();
    await expect(retire(B.ctx)).rejects.toThrow();
    expect(gCalls.filter((c) => c.startsWith("DELETE"))).toEqual([]);
    const kept = links;
    links = links.map((l) => (l.uri === "https://plateforme.example/resa" ? l : { ...l, isEditable: false }));
    await expect(retire()).rejects.toThrow(/dans votre fiche Google/);
    links = kept;
    expect(await retire()).toBe(true);
    expect(gCalls.filter((c) => c.startsWith("DELETE"))).toEqual(["DELETE /v1/locations/10/placeActionLinks/altair"]);
    expect(links.map((l) => l.uri)).toEqual(["https://plateforme.example/resa"]);
    expect(await getGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).toMatchObject({ placed: false, placedAt: null });
    expect(await retire()).toBe(false);
    expect((await placeGoogleButton(A.ctx, est, ORIGIN, db, fake, T0)).action).toBe("create");
    // Retiré chez Google pendant l'appui : c'est fait, sans erreur.
    const gone: GoogleFetcher = async (url, init) => (init.method === "DELETE" ? res(404, {}) : fake(url, init));
    expect(await removeGoogleButton(A.ctx, est, ORIGIN, db, gone, T0)).toBe(true);
  });
});

it("page fermée par un collègue : enregistrer un autre réglage ne la rouvre pas", async () => {
  const form = (extra: Record<string, unknown>) => ({
    establishmentId: est,
    enabled: true,
    maxCovers: 8,
    autoConfirm: true,
    leadMinutes: 60,
    days: 30,
    message: "",
    ...extra,
  });
  await saveOnlineSettings(A.ctx, form({ enabled: false }));
  const lu = new Set(["enabled", "maxCovers", "autoConfirm", "leadMinutes", "days"]);
  expect(await saveOnlineSettings(A.ctx, form({ message: "Terrasse ouverte" }), { inchanges: lu })).toMatchObject({
    onlineEnabled: false,
    onlineMessage: "Terrasse ouverte",
  });
  expect(await saveOnlineSettings(A.ctx, form({}))).toMatchObject({ onlineEnabled: true, onlineMessage: null });
});

it("page ouverte : un service ne peut pas perdre sa limite de couverts", async () => {
  const [midi] = await listServices(A.ctx, est);
  const service = (extra: Record<string, unknown>) =>
    ({
      establishmentId: est,
      name: midi!.name,
      weekdays: midi!.weekdays,
      firstTime: midi!.firstTime,
      lastTime: midi!.lastTime,
      slotMinutes: String(midi!.slotMinutes),
      slotCapacity: "",
      serviceCapacity: "500",
      durationMinutes: String(midi!.durationMinutes),
      active: true,
      ...extra,
    }) as never;
  await expect(saveService(A.ctx, midi!.id, service({ serviceCapacity: "" }))).rejects.toThrow(/nombre de couverts/);
  await expect(saveService(A.ctx, null, service({ name: "Brunch", serviceCapacity: "" }))).rejects.toThrow(/Brunch/);
  expect(await saveService(A.ctx, midi!.id, service({}))).toMatchObject({ serviceCapacity: 500 });
  // Un collègue passe à 400 couverts, sans le dimanche ; l'autre, page ouverte avant, ne change que la dernière arrivée.
  const jours = midi!.weekdays.filter((d) => d !== 7);
  await saveService(A.ctx, midi!.id, service({ serviceCapacity: "400", weekdays: jours }));
  const lu = new Set(["name", "weekdays", "firstTime", "slotCapacity", "serviceCapacity", "active"]);
  expect(await saveService(A.ctx, midi!.id, service({ lastTime: "14:30" }), undefined, lu)).toMatchObject({
    lastTime: "14:30",
    serviceCapacity: 400,
    weekdays: jours,
  });
  await saveService(A.ctx, midi!.id, service({}));
});

it("deux personnes en même temps : services et fermetures créés une seule fois", async () => {
  const co = await createCompany(A.ctx, { legalName: "Double SAS" });
  const e = (await createEstablishment(A.ctx, { companyId: co.id, name: "Double" })).id;
  const twice = await Promise.allSettled([1, 2].map(() => createDefaultServices(A.ctx, e, { serviceCapacity: 40 })));
  expect(twice.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await listServices(A.ctx, e)).toHaveLength(2);
  const closed = await Promise.all(
    [1, 2].map(() => closeDays(A.ctx, { establishmentId: e, from: "2026-12-30", to: "2026-12-31" }, "2026-12-20")),
  );
  expect(closed.map((c) => c.closed).sort()).toEqual([0, 2]);
});

describe("accords pris en réservant et réservations à venir", () => {
  it("cases non cochées = aucun accord ; cochées = e-mail (si adresse) et WhatsApp, origine « réservation en ligne »", async () => {
    const page = await publicBookingPage(token, T0);
    expect(page).toMatchObject({ whatsapp: null });
    await publicBook(
      token,
      {
        day: "2026-12-16",
        time: "20:00",
        covers: 3,
        name: "Sans Accord",
        phone: "0611111111",
        email: "sans@example.com",
      },
      META,
      T0,
    );
    await publicBook(
      token,
      {
        day: "2026-12-16",
        time: "20:30",
        covers: 2,
        name: "Martin",
        firstName: "Léa",
        phone: "06 22 22 22 22",
        email: "lea@example.com",
        consentEmail: "1",
        consentWhatsapp: "1",
      },
      { ...META, ip: "198.51.100.10" },
      T0,
    );
    await publicBook(
      token,
      {
        day: "2026-12-17",
        time: "19:30",
        covers: 4,
        name: "Petit",
        firstName: "Paul",
        phone: "0633333333",
        email: null,
        consentEmail: true,
        consentWhatsapp: true,
      },
      { ...META, ip: "198.51.100.11" },
      T0,
    );
    const rows = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.organizationId, A.ctx.organizationId));
    const consent = (n: string) => {
      const c = rows.find((x) => x.lastName === n)!;
      return { e: c.consentEmail, w: c.consentWhatsapp, s: c.consentSource };
    };
    expect(consent("Sans Accord")).toEqual({ e: false, w: false, s: null });
    expect(consent("Martin")).toEqual({ e: true, w: true, s: "reservation_en_ligne" });
    expect(consent("Petit")).toEqual({ e: false, w: true, s: "reservation_en_ligne" });
    // MKT-06 : quelqu'un tape le téléphone de Léa avec une autre adresse : ni la fiche de Léa ni son adresse ne sont inscrites.
    await db
      .update(schema.customers)
      .set({ consentEmail: false, consentWhatsapp: false })
      .where(and(eq(schema.customers.organizationId, A.ctx.organizationId), eq(schema.customers.lastName, "Martin")));
    await publicBook(
      token,
      {
        day: "2026-12-16",
        time: "21:00",
        covers: 2,
        name: "Intrus",
        firstName: "X",
        phone: "06 22 22 22 22",
        email: "intrus@example.com",
        consentEmail: "1",
        consentWhatsapp: undefined,
      },
      { ...META, ip: "198.51.100.12" },
      T0,
    );
    const [lea] = await db
      .select()
      .from(schema.customers)
      .where(and(eq(schema.customers.organizationId, A.ctx.organizationId), eq(schema.customers.lastName, "Martin")));
    expect(lea).toMatchObject({ consentEmail: false, email: "lea@example.com" });
    // Remise en état pour les tests suivants (couverts comptés, accords).
    await db
      .delete(schema.reservations)
      .where(and(eq(schema.reservations.organizationId, A.ctx.organizationId), eq(schema.reservations.time, "21:00")));
    await db
      .update(schema.customers)
      .set({ consentEmail: true, consentWhatsapp: true })
      .where(and(eq(schema.customers.organizationId, A.ctx.organizationId), eq(schema.customers.lastName, "Martin")));
  });

  it("à venir sur 14 jours : couverts par jour ; clients d'accord comptés ; autre organisation refusée", async () => {
    const up = await upcomingReservations(A.ctx, est, "2026-12-14");
    expect(up.days.map((d) => [d.day, d.covers])).toEqual([
      ["2026-12-16", 5],
      ["2026-12-17", 4],
    ]);
    const cl = await bookingClients(A.ctx, est, "2026-12-14");
    expect(cl).toMatchObject({ email: 1, whatsapp: 2 });
    // Refus plus récent sur une autre fiche à la même adresse : aucun envoi ne partirait, le chiffre le suit (C04-318).
    const [twin] = await db
      .insert(schema.customers)
      .values({
        organizationId: A.ctx.organizationId,
        lastName: "Martin (ancienne fiche)",
        email: "lea@example.com",
        consentEmailSource: "retrait",
        consentEmailAt: new Date("2030-01-01T00:00:00Z"),
      })
      .returning({ id: schema.customers.id });
    expect(await bookingClients(A.ctx, est, "2026-12-14")).toMatchObject({ email: 0, whatsapp: 2 });
    await db.delete(schema.customers).where(eq(schema.customers.id, twin!.id));
    await expect(upcomingReservations(B.ctx, est, "2026-12-14")).rejects.toThrow();
  });
});

describe("WhatsApp (gratuit seulement depuis la v0.477)", () => {
  it("numéro « Écrire sur WhatsApp » : enregistré, montré sur la page de réservation ; numéro invalide refusé", async () => {
    await expect(saveContactPhone(A.ctx, est, "123")).rejects.toThrow();
    await saveContactPhone(A.ctx, est, "06 12 34 56 78");
    expect(await publicBookingPage(token, T0)).toMatchObject({ whatsapp: "33612345678" });
    await expect(saveContactPhone({ ...A.ctx, role: "chef" }, est, "0612345678")).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(saveContactPhone(B.ctx, est, "0612345678")).rejects.toThrow();
  });

  it("clients d'accord comptés une fois par numéro ; aucun envoi, aucun réglage Meta ; audit du numéro", async () => {
    expect(await getWhatsapp(A.ctx, est)).toMatchObject({ contactPhone: "33612345678", audience: 2 });
    await expect(getWhatsapp(B.ctx, est)).rejects.toThrow();
    expect(await db.select().from(schema.whatsappSends)).toEqual([]);
    const actions = (
      await db
        .select({ a: schema.auditLog.action })
        .from(schema.auditLog)
        .where(eq(schema.auditLog.organizationId, A.ctx.organizationId))
    ).map((r) => r.a);
    expect(actions).toContain("whatsapp.contact");
    // Effacement d'un client : il ne compte plus.
    const [lea] = await db
      .select()
      .from(schema.customers)
      .where(and(eq(schema.customers.organizationId, A.ctx.organizationId), eq(schema.customers.lastName, "Martin")));
    await anonymizeCustomer(A.ctx, lea!.id);
    expect((await getWhatsapp(A.ctx, est)).audience).toBe(1);
  });
});
