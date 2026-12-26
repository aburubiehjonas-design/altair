import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveSeoProfile } from "@/lib/services/marketing/seo";
import { copyPresence, getPresence, runPresenceAlerts } from "@/lib/services/marketing/presence";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let one: string, two: string, other: string;
const TODAY = "2026-12-21";

const profile = (establishmentId: string, extra: Record<string, string> = {}) => ({
  establishmentId,
  description: "Trattoria de quartier à Paris 11e, pâtes fraîches et terrasse.",
  cuisines: "italienne",
  priceRange: "€€",
  phone: "01 40 00 00 00",
  email: "",
  website: "https://lelion.fr",
  menuUrl: "",
  links: { instagram: "https://instagram.com/lelion" },
  keywords: "brunch paris 11e",
  ...extra,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Presence");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Lion SAS" });
  const mk = async (name: string) =>
    (
      await createEstablishment(A.ctx, {
        companyId: co.id,
        name,
        addressLine: "1 rue",
        postalCode: "75011",
        city: "Paris",
      })
    ).id;
  one = await mk("Le Lion");
  two = await mk("Le Lionceau");
  const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
  other = (
    await createEstablishment(B.ctx, {
      companyId: coB.id,
      name: "Ailleurs",
      addressLine: "1 rue",
      postalCode: "69001",
      city: "Lyon",
    })
  ).id;
  await saveSeoProfile(A.ctx, profile(one));
  await saveSeoProfile(A.ctx, profile(two, { description: "", cuisines: "", phone: "01 50 00 00 00", keywords: "" }));
});
afterAll(async () => {
  await pool.end();
});

describe("Présence (v0.697)", () => {
  it("sans Google ni Facebook relié : plateformes « pas relié », aucune note inventée", async () => {
    const p = await getPresence(A.ctx, one, TODAY, null);
    expect(p.platforms.map((x) => [x.platform, x.linked])).toEqual([
      ["google", false],
      ["facebook", false],
      ["sites", true],
    ]);
    // Instagram renseigné dans la fiche = présence détectée, à vérifier par l'équipe (jamais lue automatiquement).
    expect(p.issues.map((x) => [x.platform, x.kind])).toEqual([["sites", "a_verifier"]]);
    expect(p.platforms[0]!.total).toBe(0);
    expect(p.score.value).toBe("50.0");
  });

  it("copie les champs cochés d'un établissement à l'autre, jamais le téléphone, audité", async () => {
    const done = await copyPresence(A.ctx, {
      from: one,
      to: two,
      fields: ["description", "cuisines", "keywords", "phone"],
    });
    expect(done).toEqual({ copied: ["description", "cuisines", "keywords"], skipped: [] });
    const [row] = await db
      .select()
      .from(schema.seoProfiles)
      .where(
        and(eq(schema.seoProfiles.organizationId, A.ctx.organizationId), eq(schema.seoProfiles.establishmentId, two)),
      );
    expect(row).toMatchObject({
      description: "Trattoria de quartier à Paris 11e, pâtes fraîches et terrasse.",
      cuisines: ["italienne"],
      keywords: ["brunch paris 11e"],
      phone: "+33150000000",
    });
    const logs = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "seo.profile.copy")),
      );
    expect(logs).toHaveLength(1);
  });

  it("une information vide à la source n'efface jamais celle de l'autre établissement", async () => {
    const SP = schema.seoProfiles;
    await db
      .update(SP)
      .set({ menuUrl: "https://lionceau.fr/carte", links: { tiktok: "https://tiktok.com/@lionceau" } })
      .where(eq(SP.establishmentId, two));
    await db.update(SP).set({ links: {} }).where(eq(SP.establishmentId, one));
    expect(await copyPresence(A.ctx, { from: one, to: two, fields: ["priceRange", "menuUrl", "links"] })).toEqual({
      copied: ["priceRange"],
      skipped: ["menuUrl", "links"],
    });
    const [row] = await db.select().from(SP).where(eq(SP.establishmentId, two));
    expect(row).toMatchObject({
      menuUrl: "https://lionceau.fr/carte",
      links: { tiktok: "https://tiktok.com/@lionceau" },
    });
    await expect(copyPresence(A.ctx, { from: one, to: two, fields: ["menuUrl"] })).rejects.toThrow(/vides/);
    await db
      .update(SP)
      .set({ links: { instagram: "https://instagram.com/lelion" } })
      .where(eq(SP.establishmentId, one));
  });

  it("refuse un lecteur, un autre restaurant, le même établissement et une liste vide", async () => {
    await expect(
      copyPresence({ ...A.ctx, role: "viewer" }, { from: one, to: two, fields: ["description"] }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(copyPresence(A.ctx, { from: other, to: two, fields: ["description"] })).rejects.toThrow();
    await expect(copyPresence(B.ctx, { from: one, to: other, fields: ["description"] })).rejects.toThrow();
    await expect(copyPresence(A.ctx, { from: one, to: one, fields: ["description"] })).rejects.toThrow(/autre/);
    await expect(copyPresence(A.ctx, { from: one, to: two, fields: ["name"] })).rejects.toThrow(/au moins une/);
    await expect(getPresence(B.ctx, one, TODAY, null)).rejects.toThrow();
  });

  it("alerte du lundi : rien un autre jour ni avant 9 h ; sans établissement relié, rien à relire", async () => {
    expect(await runPresenceAlerts(new Date("2026-12-22T10:00:00Z"))).toEqual({ notified: 0, checked: 0 });
    expect(await runPresenceAlerts(new Date("2026-12-21T06:00:00Z"))).toEqual({ notified: 0, checked: 0 });
    expect(await runPresenceAlerts(new Date("2026-12-21T09:00:00Z"))).toEqual({ notified: 0, checked: 0 });
  });

  it("alerte du lundi : tout est juste, l'établissement n'est relu qu'une fois ce jour-là, puis le lundi suivant", async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      establishmentId: two,
      provider: "meta",
      status: "connected",
      publicConfig: {},
    });
    const at = async (iso: string) => (await runPresenceAlerts(new Date(iso))).checked;
    await accesArrete(A.ctx.organizationId, true);
    expect(await at("2026-12-28T09:00:00Z")).toBe(0);
    await accesArrete(A.ctx.organizationId, false);
    expect(await at("2026-12-28T09:00:00Z")).toBe(1);
    expect(await at("2026-12-28T09:15:00Z")).toBe(0);
    expect(await at("2026-12-28T17:00:00Z")).toBe(0);
    // C16-135 : corrigé depuis, l'alerte d'un lundi passé ne reste pas « non lue ».
    const N = schema.notifications;
    await db.insert(N).values(
      [two, one].map((e) => ({
        organizationId: A.ctx.organizationId,
        userId: A.userId,
        kind: "presence_a_corriger",
        title: "2 informations à corriger en ligne",
        href: `/referencement/presence?e=${e}`,
        createdAt: new Date("2026-12-28T09:00:00Z"),
      })),
    );
    expect(await at("2027-01-04T09:00:00Z")).toBe(1);
    const left = (await db.select().from(N)).filter((n) => !n.readAt).map((n) => n.href);
    expect(left).toEqual([`/referencement/presence?e=${one}`]);
  });
});
