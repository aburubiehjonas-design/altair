import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";

describe("IA.LTAIR et le HACCP, tour 162", () => {
  it.each([
    ["combien de thermometres verifies en decembre", "les verifications de thermometres de decembre"],
    ["les verifications de sondes en decembre", "les verifications de thermometres de decembre"],
    ["combien de lots en decembre", "la tracabilite de decembre"],
    ["combien de lots enregistres hier", "la tracabilite d hier"],
    ["les lots de la semaine derniere", "la tracabilite la semaine derniere"],
    ["nos controles officiels", "quel est notre niveau alim confiance"],
    ["combien de personnes ont signe les regles", "qui n a pas signe les regles d hygiene"],
    ["combien de rappels en decembre", "combien d ecarts de rappel en decembre"],
  ])("« %s »", (question, clair) => {
    expect(enClair(question, true)).toBe(clair);
    expect(enClair(clair, true)).toBeNull();
  });

  it.each(["les rappels de paiement", "combien de rappels clients en decembre", "les lots vendus en decembre"])(
    "« %s » n'est pas une question d'hygiène",
    (question) => {
      expect(enClair(question, true)).toBeNull();
    },
  );
});
