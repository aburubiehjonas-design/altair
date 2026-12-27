import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createProduct } from "@/lib/services/purchasing/products";
import {
  labelChoices,
  labelsForPrint,
  listKitchenLabels,
  printKitchenLabel,
  saveShelfLife,
} from "@/lib/services/haccp/kitchen-labels";
import { removeClosure, saveClosure } from "@/lib/services/haccp/haccp-now";
import { openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import {
  addThermometer,
  cancelThermometerCheck,
  listThermometerChecks,
  listThermometers,
  recordThermometerCheck,
  runThermometerReminders,
  thermometersDue,
} from "@/lib/services/haccp/haccp-thermometers";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { renderKitchenLabelsPdf } from "@/lib/haccp/label-pdf";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext, crevettes: string, moutarde: string;
const NOW = new Date("2026-12-13T09:00:00Z");
const day = (d: string, h = "09:00") => new Date(`${d}T${h}:00Z`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Décongélation");
  B = await makeTenant("Autre");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Froid SAS" })).id,
      name: "Bistrot test",
    })
  ).id;
  cook = { ...A.ctx, role: "cuisine" };
  crevettes = (
    await createProduct(A.ctx, { name: "Crevettes surgelées", unit: "kg", category: "food", allergens: ["crustaces"] })
  ).id;
  moutarde = (await createProduct(A.ctx, { name: "Moutarde", unit: "kg", category: "food", allergens: ["moutarde"] }))
    .id;
});
afterAll(async () => {
  await pool.end();
});

describe("registre de décongélation", () => {
  it("durée J+n réglée par le responsable, proposée à l'impression", async () => {
    await expect(saveShelfLife(cook, { target: "thaw", id: crevettes, days: "2" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(saveShelfLife(A.ctx, { target: "thaw", id: crevettes, days: "45" })).rejects.toThrow(/30 jours/);
    await saveShelfLife(A.ctx, { target: "thaw", id: crevettes, days: "2" });
    const c = await labelChoices(cook);
    expect(c.items.find((i) => i.id === crevettes)).toMatchObject({
      thawedShelfLifeDays: 2,
      openedShelfLifeDays: null,
    });
  });

  it("l'équipe imprime l'étiquette : lot, date limite J+2, traçabilité et rappel des dates", async () => {
    const r = await printKitchenLabel(
      cook,
      { establishmentId: est, kind: "decongelation", itemId: crevettes, quantity: "2 kg", preparedBy: "Léa M." },
      NOW,
    );
    expect(r).toMatchObject({ kind: "decongelation", dlc: "2026-12-15", capped: false });
    const rows = await listKitchenLabels(cook, est, { kind: "decongelation" }, NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      productLabel: "Crevettes surgelées",
      quantity: "2 kg",
      by: "Léa M.",
      shelfLifeDays: 2,
    });
    const [trace] = await db.select().from(schema.traceLabels).where(eq(schema.traceLabels.lotNumber, r.lotNumber));
    expect(trace!.usage).toBe("decongelation");
    // Le lendemain du dernier jour, le produit décongelé apparaît dans les dates à vérifier.
    const watch = await openedProductsWatch(cook, est, day("2026-12-16"));
    expect(watch.map((w) => [w.productLabel, w.usage, w.status])).toEqual([
      ["Crevettes surgelées", "decongelation", "depassee"],
    ]);
    const { labels } = await labelsForPrint(cook, [r.id]);
    expect(labels[0]!.storageNote).toMatch(/Ne jamais recongeler/);
    const pdf = await renderKitchenLabelsPdf(labels, "62x100");
    expect(pdf.byteLength).toBeGreaterThan(1000);
  });

  it("date d'origine : DLC dépassée refusée, plafond sinon", async () => {
    await expect(
      printKitchenLabel(
        cook,
        {
          establishmentId: est,
          kind: "decongelation",
          itemId: crevettes,
          originalDlc: "2026-12-10",
          originalDateKind: "dlc",
          preparedBy: "Léa M.",
        },
        NOW,
      ),
    ).rejects.toThrow(/DLC d'origine est dépassée/);
    const r = await printKitchenLabel(
      cook,
      {
        establishmentId: est,
        kind: "decongelation",
        itemId: crevettes,
        originalDlc: "2026-12-14",
        preparedBy: "Léa M.",
      },
      NOW,
    );
    expect(r).toMatchObject({ dlc: "2026-12-14", capped: true });
  });
});

describe("produit entamé : DDM distincte de la DLC secondaire", () => {
  it("DDM passée : l'étiquette reste possible et la mention change", async () => {
    const r = await printKitchenLabel(
      cook,
      {
        establishmentId: est,
        kind: "ouverture",
        itemId: moutarde,
        days: "30",
        originalDlc: "2026-12-01",
        originalDateKind: "ddm",
        preparedBy: "Léa M.",
      },
      NOW,
    );
    expect(r).toMatchObject({ dlc: "2027-01-12", capped: false });
    const [row] = await listKitchenLabels(cook, est, { kind: "ouverture" }, NOW);
    expect(row).toMatchObject({ originalDateKind: "ddm", originalDlc: "2026-12-01" });
    const { labels } = await labelsForPrint(cook, [r.id]);
    expect(labels[0]).toMatchObject({ originalDateKind: "ddm" });
    // Sans précision, la date d'origine est une DLC.
    const r2 = await printKitchenLabel(
      cook,
      {
        establishmentId: est,
        kind: "ouverture",
        itemId: moutarde,
        days: "30",
        originalDlc: "2026-12-20",
        preparedBy: "Léa M.",
      },
      NOW,
    );
    const [k] = await db.select().from(schema.kitchenLabels).where(eq(schema.kitchenLabels.id, r2.id));
    expect(k).toMatchObject({ originalDateKind: "dlc", dlc: "2026-12-20" });
  });
});

describe("vérification mensuelle des thermomètres", () => {
  let sonde: string;
  it("seul le responsable ajoute un thermomètre ; jamais vérifié = à vérifier", async () => {
    await expect(addThermometer(cook, { establishmentId: est, name: "Sonde cuisine" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(addThermometer(B.ctx, { establishmentId: est, name: "X" })).rejects.toThrow();
    sonde = (await addThermometer(A.ctx, { establishmentId: est, name: "Sonde cuisine" })).id;
    await db
      .update(schema.haccpThermometers)
      .set({ createdAt: day("2026-10-01") })
      .where(eq(schema.haccpThermometers.id, sonde));
    expect(await thermometersDue(cook, est, NOW)).toMatchObject({ total: 1, due: 1, unreliable: 0 });
  });

  it("rappel aux responsables, au plus une fois par semaine", async () => {
    // C16-201 : sujet coupé par tous, rien n'est noté ; il part dès qu'il est rallumé, sans attendre une semaine.
    const P = schema.notificationPreferences;
    const people = await db
      .select({ id: schema.memberships.userId })
      .from(schema.memberships)
      .where(eq(schema.memberships.organizationId, A.ctx.organizationId));
    await db.insert(P).values(
      people.flatMap((p) =>
        (["in_app", "email", "push"] as const).map((channel) => ({
          organizationId: A.ctx.organizationId,
          userId: p.id,
          category: "hygiene",
          channel,
          enabled: false,
        })),
      ),
    );
    expect(await runThermometerReminders(NOW)).toBe(0);
    await db.delete(P).where(eq(P.organizationId, A.ctx.organizationId));
    // C01-358 : pendant les congés, aucun rappel ; il part à la réouverture.
    const jour = "2026-12-13";
    await saveClosure(A.ctx, est, { from: jour, to: jour, label: "Congés" });
    expect(await runThermometerReminders(NOW)).toBe(0);
    await removeClosure(A.ctx, est, jour);
    expect(await runThermometerReminders(NOW)).toBe(1);
    expect(await runThermometerReminders(new Date(NOW.getTime() + 3 * 86_400_000))).toBe(0);
    const n = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "thermometre_a_verifier"),
        ),
      );
    expect(n).toHaveLength(1);
    expect(n[0]!.title).toMatch(/Sonde cuisine/);
    expect(n[0]!.readAt).toBeNull();
    // Un deuxième thermomètre à vérifier trois jours après : un seul rappel non lu, qui nomme les deux (C16-141).
    const T = schema.haccpThermometers;
    const { id } = await addThermometer(A.ctx, { establishmentId: est, name: "Sonde bar" });
    await db
      .update(T)
      .set({ createdAt: day("2026-10-01") })
      .where(eq(T.id, id));
    expect(await runThermometerReminders(new Date(NOW.getTime() + 3 * 86_400_000))).toBe(1);
    const unread = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.kind, "thermometre_a_verifier"), isNull(schema.notifications.readAt)));
    expect(unread).toHaveLength(1);
    expect(unread[0]!.body).toMatch(/Sonde bar .*Sonde cuisine |Sonde cuisine .*Sonde bar /);
    await db.delete(schema.notifications).where(eq(schema.notifications.id, unread[0]!.id));
    await db.delete(T).where(eq(T.id, id));
    await db.update(T).set({ lastReminderAt: NOW }).where(eq(T.id, sonde));
    await db.update(schema.notifications).set({ readAt: null }).where(eq(schema.notifications.id, n[0]!.id));
  });

  it("conforme : à jour un mois ; hors tolérance sans action refusé", async () => {
    await expect(recordThermometerCheck(cook, { thermometerId: sonde, measured: "2,5" }, NOW)).rejects.toThrow(
      /indiquez ce que vous avez fait/,
    );
    await expect(
      recordThermometerCheck(cook, { thermometerId: sonde, measured: "0,3", action: "retire" }, NOW),
    ).rejects.toThrow(/aucune action/);
    const ok = await recordThermometerCheck(
      cook,
      { thermometerId: sonde, measured: "−0,4", performedBy: "Léa M." },
      NOW,
    );
    expect(ok).toMatchObject({ conform: true, measured: "-0.4", deviation: "-0.4" });
    const [t] = await listThermometers(cook, est, NOW);
    expect(t).toMatchObject({ status: "a_jour", dueOn: "2027-01-12" });
    expect(t!.last!.by).toBe("Léa M.");
    // C16-130 : vérifié depuis, le rappel n'est plus « non lu ».
    expect(await runThermometerReminders(NOW)).toBe(0);
    const [n] = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "thermometre_a_verifier"));
    expect(n!.readAt).not.toBeNull();
  });

  it("hors tolérance + remplacé : action corrective close, ancien retiré, neuf à vérifier", async () => {
    const r = await recordThermometerCheck(
      cook,
      { thermometerId: sonde, measured: "2.1", action: "remplace" },
      day("2026-12-14"),
    );
    expect(r).toMatchObject({ conform: false, deviation: "2.1" });
    const CA = schema.haccpCorrectiveActions;
    const [ca] = await db
      .select()
      .from(CA)
      .where(eq(CA.dedupKey, `thermometre:${r.id}`));
    expect(ca).toMatchObject({ source: "thermometre" });
    expect(ca!.closedAt).not.toBeNull();
    expect(ca!.actionTaken).toMatch(/Remplacé/);
    const list = await listThermometers(cook, est, day("2026-12-14"));
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(r.replacementId);
    expect(list[0]!.status).toBe("a_verifier");
  });

  it("C01-085, 086 : responsable prévenu d'un thermomètre non fiable ; vérification annulée, le thermomètre revient", async () => {
    const H = schema.haccpThermometers;
    const t = await addThermometer(A.ctx, { establishmentId: est, name: "Sonde bar", kind: "sonde" });
    const when = new Date("2026-11-20T10:00:00Z");
    // Un autre compte que le responsable : la personne qui saisit n'est pas prévenue de sa propre saisie.
    const team = { ...cook, userId: B.userId };
    const r = await recordThermometerCheck(team, { thermometerId: t.id, measured: "3", action: "remplace" }, when);
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.organizationId, A.ctx.organizationId));
    expect(notes.filter((n) => /Sonde bar » non fiable/.test(n.title)).map((n) => n.userId)).toEqual([A.userId]);
    expect((await db.select().from(H).where(eq(H.id, t.id)))[0]!.archivedAt).not.toBeNull();
    await cancelThermometerCheck(A.ctx, r.id, "Lu sur le mauvais thermomètre");
    expect((await db.select().from(H).where(eq(H.id, t.id)))[0]!.archivedAt).toBeNull();
    expect((await db.select().from(H).where(eq(H.id, r.replacementId!)))[0]!.archivedAt).not.toBeNull();
    // Retiré exprès ensuite : une annulation plus tardive ne le remet pas en service.
    const r2 = await recordThermometerCheck(cook, { thermometerId: t.id, measured: "3", action: "recale" }, when);
    await db.update(H).set({ archivedAt: new Date() }).where(eq(H.id, t.id));
    await cancelThermometerCheck(A.ctx, r2.id, "Saisi en double");
    expect((await db.select().from(H).where(eq(H.id, t.id)))[0]!.archivedAt).not.toBeNull();
  });

  it("C01-309 : « non fiable, relevés à revoir » reste non lu tant que personne ne l'a ouvert", async () => {
    const N = schema.notifications;
    const nonLus = async () =>
      (
        await db
          .select({ title: N.title })
          .from(N)
          .where(
            and(
              eq(N.organizationId, A.ctx.organizationId),
              eq(N.kind, "thermometre_a_verifier"),
              isNull(N.readAt),
              like(N.title, "%Sonde plonge%"),
            ),
          )
      ).map((n) => n.title);
    const t = await addThermometer(A.ctx, { establishmentId: est, name: "Sonde plonge", kind: "sonde" });
    const quand = new Date("2027-01-05T10:00:00Z");
    await recordThermometerCheck(
      { ...cook, userId: B.userId },
      { thermometerId: t.id, measured: "3", action: "retire" },
      quand,
    );
    const attendu = ["Thermomètre « Sonde plonge » non fiable : écart de 3,0 °C"];
    expect(await nonLus()).toEqual(attendu);
    // Passe suivante, avec un rappel pour un autre thermomètre, puis sans plus rien à vérifier.
    await runThermometerReminders(new Date(quand.getTime() + 20 * 86_400_000));
    expect(await nonLus()).toEqual(attendu);
    const H = schema.haccpThermometers;
    const actifs = await db.select({ id: H.id }).from(H).where(isNull(H.archivedAt));
    await db.update(H).set({ archivedAt: new Date() }).where(isNull(H.archivedAt));
    await runThermometerReminders(new Date(quand.getTime() + 21 * 86_400_000));
    expect(await nonLus()).toEqual(attendu);
    for (const { id } of actifs) await db.update(H).set({ archivedAt: null }).where(eq(H.id, id));
  });

  it("registre : annulation avec motif seulement, jamais réécrit ni supprimé ; présent au dossier PDF", async () => {
    const [c] = await listThermometerChecks(A.ctx, [est], { from: "2026-12-13", to: "2026-12-13" });
    await expect(cancelThermometerCheck(cook, c!.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    const C = schema.thermometerChecks;
    await expect(db.update(C).set({ measured: "0.0" }).where(eq(C.id, c!.id))).rejects.toThrow();
    await expect(db.delete(C).where(eq(C.id, c!.id))).rejects.toThrow();
    await cancelThermometerCheck(A.ctx, c!.id, "Saisi sur le mauvais thermomètre");
    expect((await listThermometerChecks(A.ctx, [est], { from: "2026-12-13", to: "2026-12-13" }))[0]!.cancelReason).toBe(
      "Saisi sur le mauvais thermomètre",
    );
    await expect(listThermometerChecks(B.ctx, [est], { from: "2026-12-01", to: "2026-12-31" })).rejects.toThrow();
    const d = await haccpDossier(A.ctx, est, { from: "2026-12-01", to: "2026-12-31" }, NOW);
    expect(d.counts.find((x) => x.label === "Vérifications des thermomètres")).toMatchObject({
      n: 1,
      cancelled: 1,
      nc: 1,
    });
    expect(d.counts.find((x) => x.label === "Décongélations")).toMatchObject({ n: 2 });
  });
});
