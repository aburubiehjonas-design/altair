import { describe, expect, it } from "vitest";
import { GoogleError, classifyError, mapReview } from "@/lib/google/business";
import {
  isGone,
  isRejected,
  postStateLabel,
  rejectedReplyMessage,
  replyStateOf,
  splitTranslation,
  violationLabel,
} from "@/lib/google/moderation";
import { FAILING_SYNC_INTERVAL_MS, pickDueListings } from "@/lib/reputation/sync-budget";
import { readHoursForm, toGoogleHours } from "@/lib/google/fiche-edit";

describe("contrôle de Google après publication", () => {
  it("état et motif d'une réponse ; motif inconnu : refus sans détail inventé", () => {
    expect(replyStateOf({})).toBeNull();
    const r = replyStateOf({ reviewReply: { comment: " Merci ", reviewReplyState: "REJECTED", policyViolation: "X" } });
    expect(r).toMatchObject({ state: "REJECTED", comment: "Merci" });
    expect(isRejected(r)).toBe(true);
    expect(isRejected(null)).toBe(false);
    expect(violationLabel("MOTIF_FUTUR")).toBeNull();
    expect(rejectedReplyMessage("MOTIF_FUTUR")).toMatch(/refusé cette réponse \(règles de contenu\)/);
    expect(rejectedReplyMessage("ADVERTISING_AND_SOLICITATION")).toMatch(/publicitaire/);
    expect(postStateLabel("PROCESSING")).toBe("contrôle par Google en cours");
    expect(postStateLabel("NOUVEL_ETAT")).toBeNull();
    expect(isGone(new GoogleError("x", 404))).toBe(true);
    expect(isGone(new Error("x"))).toBe(false);
  });

  it("réponse refusée : l'avis lu chez Google reste sans réponse", () => {
    const base = { reviewId: "r1", starRating: "FIVE", createTime: "2026-12-01T10:00:00Z" };
    const reply = { comment: "Merci", updateTime: "2026-12-01T11:00:00Z" };
    expect(mapReview({ ...base, reviewReply: reply })!.reply).toMatchObject({ text: "Merci" });
    expect(mapReview({ ...base, reviewReply: { ...reply, reviewReplyState: "REJECTED" } })!.reply).toBeNull();
  });

  it("avis traduit par Google : original et traduction séparés, dans les deux ordres", () => {
    expect(splitTranslation(null)).toEqual({ original: null, translation: null });
    expect(splitTranslation("Très bon")).toEqual({ original: "Très bon", translation: null });
    expect(splitTranslation("(Translated by Google) Very good\n\n(Original)\nTrès bon")).toEqual({
      original: "Très bon",
      translation: "Very good",
    });
    expect(splitTranslation("Très bon\n\n(Translated by Google)\nVery good")).toEqual({
      original: "Très bon",
      translation: "Very good",
    });
  });

  it("débit dépassé (403 passager) : nouvel essai ; quota 0 et API fermée : accès non accordé", () => {
    const body = (reason: string, message: string) =>
      JSON.stringify({ error: { status: "PERMISSION_DENIED", message, details: [{ reason }] } });
    expect(classifyError(403, body("RATE_LIMIT_EXCEEDED", "Quota exceeded"))).toMatchObject({
      retryable: true,
      code: null,
    });
    expect(classifyError(403, body("RATE_LIMIT_EXCEEDED", "Quota exceeded: limit 0"))).toMatchObject({
      code: "no_access",
      detail: "quota",
    });
    expect(classifyError(403, body("SERVICE_DISABLED", "API disabled"))).toMatchObject({ detail: "quota" });
  });
});

describe("fiches Google", () => {
  it("fiche en erreur relue toutes les 5 minutes, les autres chaque minute", () => {
    const now = new Date("2026-12-23T10:00:00Z");
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const l = [
      { key: "ok", lastSyncAt: ago(60_000) },
      { key: "ko", lastSyncAt: ago(60_000), failing: true },
    ];
    expect(pickDueListings(l, now).map((x) => x.key)).toEqual(["ok"]);
    expect(pickDueListings([{ ...l[1]!, lastSyncAt: ago(FAILING_SYNC_INTERVAL_MS) }], now)).toHaveLength(1);
  });

  it("ouvert 24 h sur 24 : 00:00 – 00:00 accepté et envoyé à Google de 0 h à 24 h", () => {
    const form: Record<string, string> = { h_MONDAY_0_o: "00:00", h_MONDAY_0_c: "00:00" };
    expect(toGoogleHours(readHoursForm((k) => form[k] ?? "")).periods).toEqual([
      { openDay: "MONDAY", openTime: { hours: 0 }, closeDay: "MONDAY", closeTime: { hours: 24 } },
    ]);
  });
});
