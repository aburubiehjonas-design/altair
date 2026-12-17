import { describe, expect, it } from "vitest";
import { addClosure, addOpenDay, openFromSettings } from "@/lib/haccp/opening";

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
  it("HACCP-01 : une fermeture exceptionnelle ferme ses jours, « On est ouvert » la rouvre", () => {
    const st = {
      closed: null,
      openDays: ["2026-08-15"],
      closures: [{ from: "2026-08-03", to: "2026-08-23", label: null }],
    };
    expect(openFromSettings(st, "2026-08-03")).toBe(false);
    expect(openFromSettings(st, "2026-08-23")).toBe(false);
    expect(openFromSettings(st, "2026-08-15")).toBe(true);
    expect(openFromSettings(st, "2026-08-24")).toBeNull();
  });
  it("HACCP-02 : les jours rouverts s'ajoutent sans s'écraser", () => {
    expect(addOpenDay(addOpenDay([], "2026-12-07"), "2026-12-14")).toEqual(["2026-12-07", "2026-12-14"]);
    expect(addOpenDay(["2026-12-07"], "2026-12-07")).toEqual(["2026-12-07"]);
  });
  it("fermetures : dates valides, sans chevauchement, 3 mois au plus", () => {
    const a = addClosure([], { from: "2026-08-03", to: "2026-08-23", label: "  Congés " });
    expect(a).toEqual([{ from: "2026-08-03", to: "2026-08-23", label: "Congés" }]);
    expect(() => addClosure(a, { from: "2026-08-20", to: "2026-08-25", label: null })).toThrow(/chevauche/);
    expect(() => addClosure([], { from: "2026-08-03", to: "2026-08-01", label: null })).toThrow(/suivre/);
    expect(() => addClosure([], { from: "2026-01-01", to: "2026-06-01", label: null })).toThrow(/Trois mois/);
    expect(addClosure(a, { from: "2026-05-01", to: "2026-05-01", label: null })[0]!.from).toBe("2026-05-01");
  });
});
