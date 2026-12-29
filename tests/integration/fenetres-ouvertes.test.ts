/**
 * Deux personnes sur la même fenêtre (audit 360°, chantier 12, tour 18, C12-061) : la deuxième n'efface plus le geste de la
 * première sans le savoir. Shift du planning, publication Xiaohongshu, réponse prévue sur Google. Données fictives.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { type ShiftInput } from "@/lib/services/team/planning-shifts-commun";
import { moveShift } from "@/lib/services/team/planning-rapide";
import { validateShift } from "@/lib/services/team/planning-validation";
import { shiftEncoreVu, shiftVu } from "@/lib/team/planning";
import { approveXhsPost, saveXhsPost, type XhsPostInput } from "@/lib/services/marketing/xiaohongshu-publications";
import { getXhsPost } from "@/lib/services/marketing/xiaohongshu";
import { editScheduledReply } from "@/lib/services/marketing/avis-auto-actions";
import { versionTexte, versionXhs } from "@/lib/marketing/version-vue";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string, tom: string, pic: string;
const MON = "2026-11-16"; // semaine passée : les shifts peuvent être validés
const NOW = new Date("2026-12-21T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fenêtres", "owner", ["rh", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Fenêtres SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris", city: "Paris", postalCode: "75011" })).id;
  const salarie = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-11-02",
          position: "Équipier",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  lina = await salarie("Lina");
  tom = await salarie("Tom");
  const data = Buffer.from("photo fictive");
  const [m] = await db
    .insert(schema.mediaAssets)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      title: "Salle",
      source: "upload",
      mime: "image/jpeg",
      data,
      size: data.length,
      sha256: "f".repeat(64),
    })
    .returning({ id: schema.mediaAssets.id });
  pic = m!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("fenêtre d'un shift", () => {
  const saisie = (o: Partial<ShiftInput> = {}): ShiftInput => ({
    establishmentId: est,
    employeeId: lina,
    team: "Salle",
    date: MON,
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: "",
    tag: "",
    ...o,
  });
  const lire = async (id: string) => (await db.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0]!;
  const nouveau = async (date: string) => lire((await createShift(A.ctx, saisie({ date }))).id);

  it("un collègue a changé les horaires : refus avec les horaires actuels, puis accepté en connaissance de cause", async () => {
    const s = await nouveau("2026-11-16");
    const vu = shiftVu(s);
    await moveShift(A.ctx, s.id, { startTime: "11:00", endTime: "16:00" });
    const mienne = saisie({ date: s.date, startTime: "10:00", endTime: "14:00" });
    const refus = await updateShift(A.ctx, s.id, mienne, undefined, vu).catch((e: unknown) => e);
    expect(refus).toMatchObject({ code: "conflit", message: expect.stringMatching(/16\/11, de 11:00 à 16:00/) });
    expect(await lire(s.id)).toMatchObject({ startTime: "11:00", endTime: "16:00" });
    await updateShift(A.ctx, s.id, mienne, undefined, (refus as { vu: string }).vu);
    expect(await lire(s.id)).toMatchObject({ startTime: "10:00", endTime: "14:00" });
  });
  it("shift donné à quelqu'un d'autre ou repas ajouté : jamais remis en arrière sans le dire", async () => {
    const s = await nouveau("2026-11-17");
    const vu = shiftVu(s);
    await moveShift(A.ctx, s.id, { employeeId: tom });
    await expect(updateShift(A.ctx, s.id, saisie({ date: s.date, tag: "X" }), undefined, vu)).rejects.toThrow(
      /vient d'être modifié/,
    );
    expect((await lire(s.id)).employeeId).toBe(tom);
    const t = await nouveau("2026-11-18");
    await updateShift(A.ctx, t.id, saisie({ date: t.date, meals: "1" }));
    await expect(
      updateShift(A.ctx, t.id, saisie({ date: t.date, meals: "0", tag: "X" }), undefined, shiftVu(t)),
    ).rejects.toThrow(/vient d'être modifié/);
    expect((await lire(t.id)).meals).toBe(1);
  });
  it("le même enregistrement renvoyé après une coupure passe sans message, et rien changé = comme avant", async () => {
    const s = await nouveau("2026-11-19");
    const vu = shiftVu(s);
    const mienne = saisie({ date: s.date, endTime: "17:00" });
    await updateShift(A.ctx, s.id, mienne, undefined, vu);
    await updateShift(A.ctx, s.id, mienne, undefined, vu);
    expect((await lire(s.id)).endTime).toBe("17:00");
  });
  it("valider des horaires périmés est refusé : ces heures partent en paie", async () => {
    const s = await nouveau("2026-11-20");
    const vu = shiftVu(s);
    await moveShift(A.ctx, s.id, { startTime: "10:00", endTime: "19:00" });
    const heures = { actualStart: "10:00", actualEnd: "15:00", actualBreakMinutes: "0", meals: "0" };
    await expect(validateShift(A.ctx, s.id, heures, undefined, vu)).rejects.toThrow(/vient d'être modifié/);
    expect((await lire(s.id)).validatedAt).toBeNull();
    await validateShift(A.ctx, s.id, heures, undefined, shiftVu(await lire(s.id)));
    expect((await lire(s.id)).actualEnd).toBe("15:00");
  });
  it("deux enregistrements au même instant : un seul passe, l'autre est prévenu", async () => {
    const s = await nouveau("2026-11-21");
    const vu = shiftVu(s);
    const r = await Promise.allSettled(
      ["16:00", "17:00", "18:00"].map((endTime) =>
        updateShift(A.ctx, s.id, saisie({ date: s.date, endTime }), undefined, vu),
      ),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
  it("ce que la fenêtre ne montre pas n'est pas comparé ; une valeur illisible ne bloque personne", () => {
    const s = {
      employeeId: null,
      date: MON,
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: 0,
      tag: null,
      note: "Terrasse",
      color: null,
      meals: 0,
    };
    expect(shiftEncoreVu(shiftVu({ startTime: "10:00", tag: "" }), s)).toBe(true);
    expect(shiftEncoreVu(shiftVu({ note: "" }), s)).toBe(false);
    for (const v of ["", null, undefined, "{", "null", "3"]) expect(shiftEncoreVu(v, s)).toBe(true);
  });
});

describe("publication Xiaohongshu", () => {
  const brouillon = (o: Partial<XhsPostInput> = {}): XhsPostInput => ({
    establishmentId: est,
    kind: "ambiance",
    label: "Le restaurant",
    title: "巴黎法餐｜来坐坐吧",
    body: "慢慢坐下来，享受一顿饭的时光。",
    french: "Venez.",
    hashtags: ["#巴黎美食"],
    mediaIds: [pic],
    day: "2026-12-22",
    time: "18:30",
    ...o,
  });
  it("modifiée par un collègue : ni écrasée, ni validée sans relecture ; renvoi identique accepté", async () => {
    const id = await saveXhsPost(A.ctx, brouillon(), NOW);
    const vue = versionXhs(await getXhsPost(A.ctx, id));
    const collegue = brouillon({ id, title: "巴黎晚餐｜欢迎" });
    await saveXhsPost(A.ctx, { ...collegue, vue }, NOW);
    await expect(saveXhsPost(A.ctx, brouillon({ id, vue, time: "19:00" }), NOW)).rejects.toThrow(
      /modifié par quelqu'un d'autre/,
    );
    expect(await saveXhsPost(A.ctx, { ...collegue, vue }, NOW)).toBe(id);
    expect((await getXhsPost(A.ctx, id)).title).toBe("巴黎晚餐｜欢迎");
    await db.update(schema.xiaohongshuPosts).set({ status: "a_valider" }).where(eq(schema.xiaohongshuPosts.id, id));
    await expect(approveXhsPost(A.ctx, id, NOW, undefined, vue)).rejects.toThrow(/rien n'est validé/);
    await approveXhsPost(A.ctx, id, NOW, undefined, versionXhs(await getXhsPost(A.ctx, id)));
    expect((await getXhsPost(A.ctx, id)).status).toBe("prete");
  });
});

describe("réponse prévue sur Google", () => {
  it("réécrite par un collègue : le deuxième texte ne la remplace pas en silence", async () => {
    const [v] = await db
      .insert(schema.reviews)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        source: "google",
        createdBy: A.userId,
        reviewedOn: "2026-12-01",
        rating: 5,
        fingerprint: "google:fenetre",
        externalId: "fenetre",
        externalName: "accounts/1/locations/10/reviews/fenetre",
      })
      .returning({ id: schema.reviews.id });
    const P = schema.reviewPublications;
    await db.insert(P).values({
      organizationId: A.org.id,
      establishmentId: est,
      reviewId: v!.id,
      rating: 5,
      text: "Merci beaucoup !",
      status: "scheduled",
      scheduledFor: NOW,
      nextAttemptAt: NOW,
      requestedBy: A.userId,
    });
    const texte = async () => (await db.select().from(P).where(eq(P.reviewId, v!.id)))[0]!.text;
    const vue = versionTexte("Merci beaucoup !");
    await expect(editScheduledReply(A.ctx, v!.id, "é".repeat(2100), NOW, undefined, vue)).rejects.toThrow(
      /enlevez environ 104 caractères/,
    );
    await editScheduledReply(A.ctx, v!.id, "Merci, à bientôt au restaurant.", NOW, undefined, vue);
    await expect(editScheduledReply(A.ctx, v!.id, "Merci pour tout.", NOW, undefined, vue)).rejects.toThrow(
      /modifié par quelqu'un d'autre/,
    );
    // Renvoyée après une coupure : déjà enregistrée, aucun message inquiétant.
    await editScheduledReply(A.ctx, v!.id, "Merci, à bientôt au restaurant.", NOW, undefined, vue);
    expect(await texte()).toBe("Merci, à bientôt au restaurant.");
    // Deux envois au même instant.
    const lue = versionTexte(await texte());
    const r = await Promise.allSettled(
      ["Un texte.", "Deux textes.", "Trois textes."].map((t) =>
        editScheduledReply(A.ctx, v!.id, t, NOW, undefined, lue),
      ),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
});
