import { describe, expect, it } from "vitest";
import { CANCELLED_BY_PERSON, cancelledReplyText } from "@/lib/reputation/reponse-annulee";

const NOW = new Date("2026-12-26T10:00:00Z");
const pub = (over = {}) => ({
  status: "cancelled",
  lastError: CANCELLED_BY_PERSON as string | null,
  text: "Merci Léa, à très vite !",
  updatedAt: new Date("2026-12-26T09:00:00Z"),
  ...over,
});

describe("réponse Google annulée par une personne (tour 66)", () => {
  it("le texte écrit est reproposé, même longtemps après, tant que l'avis attend une réponse", () => {
    expect(cancelledReplyText(pub(), null, NOW)).toBe("Merci Léa, à très vite !");
    expect(cancelledReplyText(pub({ updatedAt: new Date("2026-11-01T09:00:00Z") }), null, NOW)).not.toBeNull();
  });
  it("une correction annulée est reproposée deux jours, puis la réponse en ligne reprend sa place", () => {
    expect(cancelledReplyText(pub(), "Merci !", NOW)).toBe("Merci Léa, à très vite !");
    expect(cancelledReplyText(pub({ updatedAt: new Date("2026-12-24T09:59:00Z") }), "Merci !", NOW)).toBeNull();
    expect(cancelledReplyText(pub(), " Merci Léa, à très vite !", NOW)).toBeNull();
  });
  it("rien pour une réponse prévue, vide, ou annulée pour une autre raison", () => {
    expect(cancelledReplyText(null, null, NOW)).toBeNull();
    expect(cancelledReplyText(pub({ status: "scheduled", lastError: null }), null, NOW)).toBeNull();
    expect(cancelledReplyText(pub({ lastError: "Réponse saisie à la main." }), null, NOW)).toBeNull();
    expect(cancelledReplyText(pub({ text: "  " }), null, NOW)).toBeNull();
  });
});
