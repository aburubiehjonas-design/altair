import { describe, expect, it } from "vitest";
import { openFromSettings } from "@/lib/haccp/opening";

describe("Jours d'ouverture HACCP (H-06)", () => {
  it("sans réglage : on suit le planning", () => {
    expect(openFromSettings(null, "2026-12-14")).toBeNull();
    expect(openFromSettings({ closed: null, openOn: null }, "2026-12-14")).toBeNull();
  });
  it("jours fixes : fermé le lundi (0), ouvert le mardi", () => {
    const st = { closed: [0, 6], openOn: null };
    expect(openFromSettings(st, "2026-12-14")).toBe(false); // lundi
    expect(openFromSettings(st, "2026-12-15")).toBe(true); // mardi
    expect(openFromSettings(st, "2026-12-20")).toBe(false); // dimanche
  });
  it("« On est ouvert » du jour l'emporte, seulement ce jour-là", () => {
    expect(openFromSettings({ closed: [0], openOn: "2026-12-14" }, "2026-12-14")).toBe(true);
    expect(openFromSettings({ closed: null, openOn: "2026-12-14" }, "2026-12-14")).toBe(true);
    expect(openFromSettings({ closed: null, openOn: "2026-12-13" }, "2026-12-14")).toBeNull();
  });
});
