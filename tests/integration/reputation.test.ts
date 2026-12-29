import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { ReviewError } from "@/lib/services/marketing/reputation-commun";
import { addReview, importReviews } from "@/lib/services/marketing/reputation";
import { deleteReview, saveNote, saveReply } from "@/lib/services/marketing/reputation-reponses";
import { getReview, reviewFigures, unansweredReviews, listReviews } from "@/lib/services/marketing/reputation-lecture";
import { getSettings, saveSettings } from "@/lib/services/marketing/reputation-reglages";
import { versionTexte } from "@/lib/marketing/version-vue";
import { listAlerts } from "@/lib/services/core/alerts";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-29";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avis");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Avis SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("réputation", () => {
  it("saisie : note, date, doublon refusé, droits", async () => {
    const r = await addReview(
      A.ctx,
      {
        establishmentId: est,
        source: "google",
        reviewedOn: "2026-11-25",
        rating: 2,
        author: "Marie Test",
        text: "Service lent",
      },
      TODAY,
    );
    expect(r).toMatchObject({ rating: 2, repliedAt: null });
    await expect(
      addReview(
        A.ctx,
        {
          establishmentId: est,
          source: "google",
          reviewedOn: "2026-11-25",
          rating: 2,
          author: "Marie Test",
          text: "Service lent",
        },
        TODAY,
      ),
    ).rejects.toThrow(/déjà/);
    await expect(
      addReview(A.ctx, { establishmentId: est, source: "google", reviewedOn: "2026-12-25", rating: 5 }, TODAY),
    ).rejects.toThrow(/futur/);
    await expect(
      addReview(A.ctx, { establishmentId: est, source: "google", reviewedOn: "2026-11-25", rating: 6 }, TODAY),
    ).rejects.toThrow(/Note/);
    await expect(
      addReview(as("viewer"), { establishmentId: est, source: "google", reviewedOn: "2026-11-25", rating: 5 }, TODAY),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      addReview(B.ctx, { establishmentId: est, source: "google", reviewedOn: "2026-11-25", rating: 5 }, TODAY),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getReview(B.ctx, r.id)).rejects.toThrow(ReviewError);
    expect((await listReviews(as("viewer"), { selection: est }, TODAY)).rows).toHaveLength(1);
  });

  it("avis négatif en attente : alerte, brouillon, réponse enregistrée", async () => {
    const alerts = await listAlerts(A.ctx, [est], TODAY);
    const a = alerts.find((x) => x.kind === "avis");
    expect(a).toMatchObject({ severity: "warning", title: "Avis 2 ★ sans réponse (Marie Test)" });
    const id = a!.href.split("/").pop()!;
    await saveSettings(A.ctx, est, { reviewUrl: "https://g.page/r/exemple/review", signature: "Paul, le patron" });
    await expect(saveSettings(A.ctx, est, { reviewUrl: "http://pas-sur" })).rejects.toThrow(/https/);
    const g = await getReview(A.ctx, id);
    expect(g.draft).toMatch(/^Bonjour Marie,/);
    expect(g.draft).toMatch(/Paul, le patron$/);
    expect(g.draft).toContain("vos remarques sur le service et l'attente");
    // Tour 19 de l'appli MARKETING : ni réponse vide « retirée », ni fin de texte coupée en silence.
    await expect(saveReply(A.ctx, id, "  ")).rejects.toThrow(/vide/);
    await expect(saveReply(A.ctx, id, "a".repeat(5001))).rejects.toThrow(/Réponse trop longue/);
    await expect(saveNote(A.ctx, id, "a".repeat(2001))).rejects.toThrow(/Note trop longue/);
    await saveReply(A.ctx, id, g.draft, new Date("2026-11-29T10:00:00Z"));
    const vide = versionTexte(null);
    // Réponse d'un collègue enregistrée pendant la saisie (tour 51) : gardée ; le même envoi refait après une coupure passe.
    const sansReponse = versionTexte(null);
    await expect(
      saveReply(A.ctx, id, "Une autre réponse, plus courte.", undefined, undefined, sansReponse),
    ).rejects.toThrow(/modifié par quelqu'un/);
    await saveReply(A.ctx, id, g.draft, new Date("2026-11-29T10:00:00Z"), undefined, sansReponse);
    await saveNote(A.ctx, id, "Rappelée, offert un dessert", undefined, vide);
    // Un collègue avait la page ouverte avant cette note : la sienne ne la remplace pas sans qu'il l'ait lue.
    await expect(saveNote(A.ctx, id, "Rien à signaler", undefined, vide)).rejects.toThrow(/modifié par quelqu'un/);
    expect((await getReview(A.ctx, id)).review.internalNote).toBe("Rappelée, offert un dessert");
    await saveNote(A.ctx, id, "Rappelée, offert un dessert", undefined, vide); // double envoi : sans effet
    expect((await listAlerts(A.ctx, [est], TODAY)).some((x) => x.kind === "avis")).toBe(false);
    const { stats } = await listReviews(A.ctx, { selection: est, filter: "a_repondre" }, TODAY);
    expect(stats).toMatchObject({ count: 1, responseRatePct: 100, lateNegative: 0 });
    expect((await getSettings(A.ctx, est)).reviewUrl).toBe("https://g.page/r/exemple/review");
  });

  it("import CSV : lignes valides ajoutées, doublons ignorés, erreurs détaillées ; suppression journalisée", async () => {
    const csv = "date;note;auteur;texte\n2026-11-20;5;Jean;Parfait\n2026-11-21;4;Léa;Très bien\n2026-11-22;9;X;Y\n";
    expect(await importReviews(A.ctx, est, csv, "tripadvisor", TODAY)).toMatchObject({ added: 2, duplicates: 0 });
    const again = await importReviews(A.ctx, est, csv, "tripadvisor", TODAY);
    expect(again).toMatchObject({ added: 0, duplicates: 2 });
    expect(again.errors).toEqual([{ line: 4, message: "Note invalide (1 à 5)" }]);
    const { rows, stats } = await listReviews(A.ctx, { selection: est }, TODAY);
    expect(stats).toMatchObject({ count: 3, average: "3.7" });
    // Appli MARKETING : la liste seule, mêmes avis, sans les chiffres.
    // Accueil : mêmes nombres que la page Avis, sans relire la liste (C10-056).
    expect(await reviewFigures(A.ctx, est, TODAY)).toEqual(stats);
    const open = rows.filter((r) => !r.repliedAt);
    expect(await unansweredReviews(A.ctx, est)).toEqual({
      count: open.length,
      low: open.filter((r) => r.rating <= 2).length,
      alone: 0,
      again: 0,
    });
    const light = await listReviews(A.ctx, { selection: est, statistics: false }, TODAY);
    expect(light.rows.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(light.stats.count).toBe(0);
    const th = await listReviews(A.ctx, { selection: est, theme: "attente" }, TODAY);
    expect(th.rows.map((r) => r.author)).toEqual(["Marie Test"]);
    expect(th.rows[0]!.themes).toEqual(["service", "attente"]);
    expect(th.themes).toMatchObject({
      analysed: 3,
      themes: [
        { code: "service", negative: 1 },
        { code: "attente", negative: 1 },
      ],
    });
    expect((await listReviews(A.ctx, { selection: est, theme: "inconnu" }, TODAY)).rows).toHaveLength(3);
    // Recherche (tour 109) : nom ou mots de l'avis, dans n'importe quel ordre, sans accents ni majuscules.
    const cherche = async (q: string, more = {}) =>
      (await listReviews(A.ctx, { selection: est, q, ...more }, TODAY)).rows.map((r) => r.author);
    expect(await cherche("LENT màrie")).toEqual(["Marie Test"]);
    expect(await cherche("marie", { theme: "attente" })).toEqual(["Marie Test"]);
    expect(await cherche("introuvable")).toEqual([]);
    expect(await cherche("marie\u0000%_")).toEqual([]);
    expect(await cherche("  ")).toHaveLength(3);
    expect(await listReviews(A.ctx, { selection: est, q: "marie", perPage: 1 }, TODAY)).toMatchObject({ total: 1 });
    // Page vidée par les réponses qu'on vient d'envoyer : la dernière page existante, jamais une liste vide.
    const last = await listReviews(A.ctx, { selection: est, page: 9, perPage: 2 }, TODAY);
    expect(last).toMatchObject({ total: 3 });
    expect(last.rows.map((r) => r.id)).toEqual([rows[2]!.id]);
    // Avis de plus d'un an : absent du nombre affiché à côté du thème, donc absent de la liste du thème.
    const old = await addReview(
      A.ctx,
      { establishmentId: est, source: "google", reviewedOn: "2025-06-01", rating: 1, author: "Old", text: "Trop lent" },
      TODAY,
    );
    const attente = await listReviews(A.ctx, { selection: est, theme: "attente" }, TODAY);
    expect(attente.total).toBe(1);
    expect((await listReviews(A.ctx, { selection: est }, TODAY)).rows).toHaveLength(4);
    await deleteReview(A.ctx, old.id);
    await deleteReview(A.ctx, rows[0]!.id);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audit.map((x) => x.action)).toEqual(
      expect.arrayContaining([
        "review.create",
        "review.reply",
        "review.note",
        "review.import",
        "review.delete",
        "review.settings",
      ]),
    );
  });
});
