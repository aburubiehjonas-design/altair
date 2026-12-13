import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { archiveEvent, calendarSettings, createEvent, getEvent, listEvents, prepareEvent, runMarketingCalendar, scheduledMenuCard, setAutoMoments } from "@/lib/services/marketing-calendar";
import { getPoster } from "@/lib/services/posters";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Calendrier marketing (v0.383). Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
// 13/12/2026 à 9 h (Paris).
const NOW = new Date("2026-12-13T08:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Calendrier");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Calendrier SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Calendrier", city: "Lyon" })).id;
});
afterAll(async () => { await pool.end(); });

describe("calendrier marketing", () => {
  it("un match dans 2 jours : affiche, image Instagram, légende et actualité Google préparées tout de suite", async () => {
    const id = await createEvent(A.ctx, { establishmentId: est, kind: "match", date: "2026-12-15", detail: "France – Brésil", offer: "Pinte à 5 €" }, NOW);
    const ev = await getEvent(A.ctx, id);
    expect(ev.status).toBe("pret");
    expect(ev.eventTime).toBe("21:00");
    const poster = await getPoster(A.ctx, ev.posterId!);
    expect(poster.template).toBe("soiree_match");
    expect(poster.format).toBe("a4");
    expect(poster.fields.sous_titre).toBe("France – Brésil");
    expect(poster.fields.offre).toBe("Pinte à 5 €");
    expect(JSON.stringify(poster.fields)).not.toMatch(/\[/);
    const insta = await getPoster(A.ctx, ev.socialPosterId!);
    expect(insta.customSize).toEqual({ w: 1080, h: 1350, unit: "px" });
    expect(ev.caption).toContain("France – Brésil");
    const [g] = await db.select().from(schema.googlePosts).where(eq(schema.googlePosts.id, ev.googlePostId!));
    expect(g).toMatchObject({ topicType: "EVENT", status: "brouillon", source: "evenement", sourceKey: `calendrier:${id}`, eventStartDate: "2026-12-15", eventStartTime: "21:00" });
    expect(ev.notes).toEqual(["Google pas relié : l'actualité attend."]);
    // Refaire ne double rien.
    const again = await prepareEvent(A.ctx, id, NOW);
    expect(again.posterId).toBe(ev.posterId);
    expect((await db.select().from(schema.googlePosts).where(eq(schema.googlePosts.establishmentId, est))).length).toBe(1);
  });

  it("Saint-Valentin : attend son jour de préparation, puis le planificateur prépare", async () => {
    const id = await createEvent(A.ctx, { establishmentId: est, kind: "saint_valentin", date: "2027-02-14", offer: "79 € pour deux", google: false }, NOW);
    expect((await getEvent(A.ctx, id)).status).toBe("a_venir");
    expect(await runMarketingCalendar(new Date("2027-01-30T08:00:00Z"))).toEqual({ added: 0, prepared: 0 });
    expect(await runMarketingCalendar(new Date("2027-01-31T08:00:00Z"))).toEqual({ added: 0, prepared: 1 });
    const ev = await getEvent(A.ctx, id);
    expect(ev.status).toBe("pret");
    expect(ev.googlePostId).toBeNull();
    expect((await getPoster(A.ctx, ev.posterId!)).fields.offre).toBe("79 € pour deux");
  });

  it("moments de l'année automatiques : ajoutés une fois, jamais rajoutés une fois retirés", async () => {
    expect((await calendarSettings(A.ctx, est)).autoMoments).toBe(false);
    await setAutoMoments(A.ctx, est, true, NOW);
    const kinds = (await listEvents(A.ctx, [est], "2026-12-13")).filter((e) => e.auto).map((e) => `${e.kind}|${e.eventDate}`);
    expect(kinds).toEqual(["noel|2026-12-25", "nouvel_an|2026-12-31", "epiphanie|2027-01-06", "chandeleur|2027-02-02"]);
    const noel = (await listEvents(A.ctx, [est], "2026-12-13")).find((e) => e.kind === "noel")!;
    expect(noel.status).toBe("pret"); // 21 jours avant : déjà dans la période
    await archiveEvent(A.ctx, noel.id);
    expect((await runMarketingCalendar(NOW)).added).toBe(0);
    expect((await listEvents(A.ctx, [est], "2026-12-13")).some((e) => e.kind === "noel")).toBe(false);
  });

  it("carte prévue pendant l'événement (crochet des cartes de l'année)", async () => {
    const [src] = await db.insert(schema.menuCardSources).values({ organizationId: A.ctx.organizationId, establishmentId: est, fileName: "carte.pdf", pdf: Buffer.from("%PDF-1.4"), size: 8, sha256: "0".repeat(64), items: [], pages: [], createdBy: A.ctx.userId } as never).returning();
    const [card] = await db.insert(schema.menuCards).values({ organizationId: A.ctx.organizationId, establishmentId: est, sourceId: src!.id, title: "Carte de Noël", createdBy: A.ctx.userId }).returning();
    await createEvent(A.ctx, { establishmentId: est, kind: "soiree", title: "Semaine de Noël", date: "2026-12-20", endDate: "2026-12-26", menuCardId: card!.id, poster: false, social: false, google: false }, NOW);
    expect(await scheduledMenuCard(A.ctx.organizationId, est, "2026-12-19")).toBeNull();
    expect((await scheduledMenuCard(A.ctx.organizationId, est, "2026-12-24"))?.menuCardId).toBe(card!.id);
    expect(await scheduledMenuCard(B.ctx.organizationId, est, "2026-12-24")).toBeNull();
  });

  it("droits et cloisonnement", async () => {
    await expect(createEvent(as("viewer"), { establishmentId: est, kind: "match", date: "2026-12-20" }, NOW)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(createEvent(B.ctx, { establishmentId: est, kind: "match", date: "2026-12-20" }, NOW)).rejects.toThrow();
    await expect(listEvents(B.ctx, [est], "2026-12-13")).rejects.toThrow();
    await expect(createEvent(A.ctx, { establishmentId: est, kind: "inconnu", date: "2026-12-20" }, NOW)).rejects.toThrow("Type d'événement inconnu.");
    await expect(createEvent(A.ctx, { establishmentId: est, kind: "match", date: "2026-12-01" }, NOW)).rejects.toThrow("Cette date est passée.");
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "marketing_event.prepare")));
    expect(audit.length).toBeGreaterThan(0);
  });
});
