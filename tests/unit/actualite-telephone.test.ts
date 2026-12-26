/** Numéro de téléphone dans une actualité Google (appli MARKETING, tour 76). */
import { describe, expect, it } from "vitest";
import { hasPhone } from "@/lib/google-posts/telephone";

describe("Téléphone dans le texte d'une actualité", () => {
  it("reconnu sous toutes ses écritures", () => {
    for (const t of [
      "0143290000",
      "Réservez au 01 43 29 00 00.",
      "Tél. : 01.43.29.00.00",
      "+33 1 43 29 00 00",
      "+33 (0)1 43 29 00 00",
      "0033143290000",
      "au 06-12-34-56-78 !",
    ])
      expect(hasPhone(t), t).toBe(true);
  });
  it("prix, dates, heures et codes ne sont pas des téléphones", () => {
    for (const t of [
      "Menu à 24,50 €",
      "Du 01/12/2026 au 05/01/2027",
      "De 12 h 30 à 14 h 30",
      "75001 Paris",
      "SIRET 80012345600012",
      "",
    ])
      expect(hasPhone(t), t).toBe(false);
  });
});
