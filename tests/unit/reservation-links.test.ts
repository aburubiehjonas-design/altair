import { describe, expect, it } from "vitest";
import { reservationNoticeHref, reservationsOpen } from "@/lib/reservations/links";
import { SIDES, viewFor } from "@/lib/modules/packs";

describe("Liens des notifications de réservation (v0.541, MKT-04)", () => {
  it("jamais vers le module Réservations quand il est masqué", () => {
    const href = reservationNoticeHref("e1", "2026-12-24");
    if (reservationsOpen()) expect(href).toBe("/reservations?e=e1&d=2026-12-24");
    else expect(href).toBe("/reservations-google?e=e1&j=2026-12-24#jour-2026-12-24");
  });

  it("module Réservations hors des packs : masqué tant que le côté « autres modules » est éteint", () => {
    expect(reservationsOpen(viewFor(["marketing"], { ...SIDES, "autres-modules": false }))).toBe(false);
  });
});
