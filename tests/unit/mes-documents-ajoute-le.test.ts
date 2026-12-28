import { describe, expect, it } from "vitest";
import { addedOn } from "@/app/mon-planning/documents/ajoute-le";

describe("Mes documents : quand le document a été ajouté (tour 144)", () => {
  const createdAt = new Date("2026-12-28T23:05:00Z");
  it("l'heure de Paris tant que le salarié peut le retirer, pour distinguer deux envois du même jour", () => {
    expect(addedOn({ createdAt, canWithdraw: true })).toBe("29/12/2026 à 00:05");
  });
  it("le jour seul ensuite", () => {
    expect(addedOn({ createdAt, canWithdraw: false })).toBe("29/12/2026");
  });
});
