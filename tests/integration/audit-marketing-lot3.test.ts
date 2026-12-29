/**
 * Audit Marketing, lot 3 « Rapide et léger » (v0.583) :
 * - MK-10 : avis paginés par la base (total exact, page 2, plus de plafond à 300) ;
 * - MK-11 : export clients en une requête, au-delà de 50 fiches ;
 * - MK-13 : la limite Gmail compte toute la file d'e-mails de la boîte du restaurant sur 24 h ;
 * - MK-17 : la page de réservation ne s'ouvre pas tant qu'un service actif n'a pas de capacité ;
 * - MK-27 : le compteur de scans du QR d'avis ne se gonfle pas depuis une même connexion ;
 * - MK-12 : miniature WebP créée au dépôt d'une image de Mes fichiers.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createCanvas } from "@napi-rs/canvas";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { listReviews } from "@/lib/services/marketing/reputation-lecture";
import { createCustomer, exportCustomers, setConsent } from "@/lib/services/reservations/customers";
import { createCampaign, sendCampaign } from "@/lib/services/marketing/marketing";
import { createDefaultServices, listServices, saveService } from "@/lib/services/reservations/reservations-services";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { saveSettings } from "@/lib/services/marketing/reputation-reglages";
import {
  QR_SCAN_IP_LIMIT,
  resolveReviewQr,
  reviewQrUrl,
  savePlatform,
} from "@/lib/services/marketing/review-platforms";
import { addMarketingFile, readMarketingThumb, THUMB_WIDTH } from "@/lib/services/marketing/marketing-files";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-18";
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Lot3Mkt");
  const co = await createCompany(A.ctx, { legalName: "Lot3 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Léger" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("audit Marketing lot 3 (v0.583)", () => {
  it("MK-10 : 320 avis, pages tirées par la base, total exact, chiffres sur tous les avis", async () => {
    await db.insert(schema.reviews).values(
      Array.from({ length: 320 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "google",
        reviewedOn: new Date(Date.parse("2026-12-17T12:00:00Z") - i * 86_400_000).toISOString().slice(0, 10),
        rating: i % 5 === 0 ? 2 : 5,
        author: `Client ${i}`,
        text: i === 319 ? "Service très lent, attente interminable" : "Très bon",
        fingerprint: `lot3-${i}`,
        createdBy: A.ctx.userId,
      })),
    );
    const p1 = await listReviews(A.ctx, { selection: est, page: 1, perPage: 20 }, TODAY);
    expect(p1.total).toBe(320);
    expect(p1.rows).toHaveLength(20);
    expect(p1.stats.count).toBe(320);
    expect(p1.rows[0]!.author).toBe("Client 0");
    const last = await listReviews(A.ctx, { selection: est, page: 16, perPage: 20 }, TODAY);
    expect(last.rows.at(-1)!.author).toBe("Client 319"); // au-delà des 300 d'avant
    const neg = await listReviews(A.ctx, { selection: est, filter: "negatifs", page: 2, perPage: 50 }, TODAY);
    expect(neg.total).toBe(64);
    expect(neg.rows).toHaveLength(14);
    expect(neg.rows.every((r) => r.rating <= 2)).toBe(true);
    const all = await listReviews(A.ctx, { selection: est, all: true }, TODAY);
    expect(all.rows).toHaveLength(320);
  });

  it("MK-11 : export de 120 fiches en une fois", async () => {
    for (let i = 0; i < 120; i++) await createCustomer(A.ctx, { lastName: `Export ${i}` });
    const rows = await exportCustomers(A.ctx, TODAY);
    expect(rows.filter((r) => r.lastName.startsWith("Export "))).toHaveLength(120);
  });

  it("MK-13 : confirmations et autres e-mails de la boîte comptent dans la limite des campagnes", async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.lot3@example.com", senderName: "Le Léger", appUrl: "https://altair.example" },
    });
    for (const k of ["a", "b", "c"]) {
      const c = await createCustomer(A.ctx, { lastName: `Accord ${k}`, email: `${k}.lot3@example.com` });
      await setConsent(A.ctx, c.id, { email: true, sms: false, source: "ecrit" });
    }
    await db.execute(sql`
      INSERT INTO email_outbox (organization_id, kind, to_email, subject, text)
      SELECT ${A.ctx.organizationId}, 'reservation_confirmee', 'x' || g || '@example.com', 'Réservation', 'ok'
      FROM generate_series(1, 448) g`);
    // E-mails partis par la boîte ALTAIR (secours) : hors de la boîte Gmail du restaurant.
    await db.execute(sql`
      INSERT INTO email_outbox (organization_id, kind, to_email, subject, text, via)
      SELECT ${A.ctx.organizationId}, 'invitation', 'p' || g || '@example.com', 'Invitation', 'ok', 'plateforme'
      FROM generate_series(1, 30) g`);
    const c = await createCampaign(A.ctx, {
      establishmentId: est,
      title: "Hiver",
      segment: "accord",
      subject: "Carte d'hiver",
      body: "Bonjour {prénom}",
    });
    await expect(sendCampaign(A.ctx, c.id, TODAY)).rejects.toThrow(
      /2 destinataires possibles.*448 e-mails déjà partis/,
    );
    await db.execute(
      sql`DELETE FROM email_outbox WHERE organization_id = ${A.ctx.organizationId} AND kind = 'reservation_confirmee' AND to_email IN ('x1@example.com', 'x2@example.com')`,
    );
    expect(await sendCampaign(A.ctx, c.id, TODAY)).toEqual({ recipients: 3, heldUntil: null, left: 0 });
  });

  it("MK-17 : page fermée tant qu'un service actif n'a pas de capacité", async () => {
    const co = await createCompany(A.ctx, { legalName: "Cap SAS" });
    const e2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sans Limite" })).id;
    const settings = {
      establishmentId: e2,
      enabled: true,
      maxCovers: 8,
      autoConfirm: false,
      leadMinutes: 60,
      days: 30,
      message: "",
    };
    await expect(saveOnlineSettings(A.ctx, settings)).rejects.toThrow(/au moins un service/);
    await createDefaultServices(A.ctx, e2);
    await expect(saveOnlineSettings(A.ctx, settings)).rejects.toThrow(/Midi, Soir/);
    for (const s of await listServices(A.ctx, e2))
      await saveService(A.ctx, s.id, {
        establishmentId: e2,
        name: s.name,
        weekdays: s.weekdays,
        firstTime: s.firstTime,
        lastTime: s.lastTime,
        slotMinutes: s.slotMinutes,
        durationMinutes: s.durationMinutes,
        serviceCapacity: 40,
      });
    expect((await saveOnlineSettings(A.ctx, settings)).onlineEnabled).toBe(true);
    // Fermer reste toujours possible.
    expect((await saveOnlineSettings(A.ctx, { ...settings, enabled: false })).onlineEnabled).toBe(false);
  });

  it("MK-27 : une même connexion compte au plus 3 scans par heure ; le renvoi a toujours lieu", async () => {
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/leger/review" });
    await savePlatform(A.ctx, est, "tripadvisor", {
      pageUrl: "https://www.tripadvisor.fr/Restaurant_Review-l",
      reviewUrl: "https://www.tripadvisor.fr/UserReviewEdit-l",
      inQr: true,
    });
    const token = (await reviewQrUrl(A.ctx, est, "https://altair.test"))!.split("/avis/")[1]!;
    const now = new Date("2026-12-18T12:00:00Z");
    for (let i = 0; i < QR_SCAN_IP_LIMIT + 4; i++)
      expect(await resolveReviewQr(token, now, undefined, "203.0.113.9")).not.toBeNull();
    await resolveReviewQr(token, now, undefined, "203.0.113.10");
    const [n] = await db
      .select({ n: sql<number>`coalesce(sum(${schema.reviewQrScans.scans}), 0)::int` })
      .from(schema.reviewQrScans)
      .where(eq(schema.reviewQrScans.establishmentId, est));
    expect(n!.n).toBe(QR_SCAN_IP_LIMIT + 1);
  });

  it("MK-12 : miniature WebP de 480 px au dépôt ; aucune pour un PDF", async () => {
    const c = createCanvas(1600, 1200);
    const g = c.getContext("2d");
    g.fillStyle = "#c33";
    g.fillRect(0, 0, 1600, 1200);
    const png = new Uint8Array(await c.encode("png"));
    const id = await addMarketingFile(A.ctx, {
      establishmentId: est,
      kind: "affiche",
      fileName: "grande.png",
      bytes: png,
    });
    const [row] = await db
      .select({ thumb: schema.marketingFiles.thumb })
      .from(schema.marketingFiles)
      .where(and(eq(schema.marketingFiles.id, id), eq(schema.marketingFiles.organizationId, A.ctx.organizationId)));
    expect(row!.thumb).not.toBeNull();
    expect(row!.thumb!.subarray(8, 12).toString("ascii")).toBe("WEBP");
    expect(row!.thumb!.length).toBeLessThan(png.length);
    const t = await readMarketingThumb(A.ctx, id);
    expect(t?.mime).toBe("image/webp");
    const { loadImage } = await import("@napi-rs/canvas");
    expect((await loadImage(Buffer.from(t!.data))).width).toBe(THUMB_WIDTH);
    const pdf = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
    const pid = await addMarketingFile(A.ctx, { establishmentId: est, kind: "menu", fileName: "menu.pdf", bytes: pdf });
    expect(await readMarketingThumb(A.ctx, pid)).toBeNull();
  });
});
