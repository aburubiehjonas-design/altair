import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkDeclaredTime, correctedDeviceTime } from "@/lib/haccp/offline-time";
import { lirePage } from "../lire-page";

/** Appli HACCP, tour 12 : saisies faites sans réseau sur une tablette dont l'horloge est fausse. */
const NOW = new Date("2026-12-24T10:00:00.000Z");
const iso = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();

describe("heure d'une saisie faite sans réseau", () => {
  it("horloge juste : l'heure de l'appareil est gardée telle quelle", () => {
    expect(correctedDeviceTime(iso(-40), iso(0), NOW)).toBe(iso(-40));
    expect(correctedDeviceTime(iso(-40), iso(1.5), NOW)).toBe(iso(-40));
  });
  it("tablette en avance d'une heure : le relevé fait il y a 20 minutes n'est plus refusé, et bien daté", () => {
    const at = iso(60 - 20);
    expect(() => checkDeclaredTime(new Date(at), NOW)).toThrow("futur");
    const corrige = correctedDeviceTime(at, iso(60), NOW);
    expect(corrige).toBe(iso(-20));
    expect(checkDeclaredTime(new Date(corrige), NOW).toISOString()).toBe(iso(-20));
  });
  it("tablette en retard de trois heures : daté à l'heure vraie", () => {
    expect(correctedDeviceTime(iso(-180 - 20), iso(-180), NOW)).toBe(iso(-20));
  });
  it("trop ancien reste trop ancien, quelle que soit l'horloge", () => {
    const at = correctedDeviceTime(iso(-180 - 13 * 60), iso(-180), NOW);
    expect(() => checkDeclaredTime(new Date(at), NOW)).toThrow("trop ancienne");
  });
  it("heure d'envoi absente, abîmée ou antérieure à la saisie : rien n'est inventé", () => {
    for (const s of [undefined, null, "", "hier", iso(-60)])
      expect(correctedDeviceTime(iso(-20), s, NOW)).toBe(iso(-20));
    expect(correctedDeviceTime("abîmé", iso(-60), NOW)).toBe("abîmé");
  });
  it("la saisie gardée porte le prénom affiché sur la tablette", () => {
    expect(readFileSync("src/app/tablette/haccp-who-bar.tsx", "utf8")).toContain("data-person={p.id}");
    expect(readFileSync("src/app/(app)/haccp/offline-sync.tsx", "utf8")).toContain("person: personOnScreen()");
    expect(lirePage("src/app/(app)/haccp/round-form.tsx")).toContain("person: personOnScreen()");
  });
});
