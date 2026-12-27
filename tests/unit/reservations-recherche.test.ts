import { describe, expect, it } from "vitest";
import { bookingQuery, matchesBooking } from "@/lib/reservations/recherche";

const r = { name: "Maël Essai", phone: "+33612345678", email: "mael@exemple.fr" };

describe("recherche d'une réservation", () => {
  it("trouve le client par son nom, sans accent ni ordre", () => {
    expect(matchesBooking(r, "essai mael")).toBe(true);
    expect(matchesBooking(r, "dupont")).toBe(false);
  });
  it("trouve le client par son téléphone, tel qu'on le lit ou qu'on le colle", () => {
    for (const q of ["06 12 34 56 78", "0612345678", "+33 6 12 34 56 78", "56 78"])
      expect(matchesBooking(r, q)).toBe(true);
    expect(matchesBooking(r, "06 99 99 99 99")).toBe(false);
  });
  it("deux chiffres ne ramènent pas tout le monde", () => expect(matchesBooking(r, "12")).toBe(false));
  it("sans téléphone ni e-mail, le nom suffit", () => {
    expect(matchesBooking({ name: "王伟", phone: null }, "王伟")).toBe(true);
    expect(matchesBooking({ name: "王伟", phone: null }, "0612345678")).toBe(false);
  });
  it("une adresse abîmée ne casse pas la page", () => {
    expect(bookingQuery(["a", "b"])).toBe("");
    expect(bookingQuery(`  ${"x".repeat(200)}`)).toHaveLength(80);
  });
});
