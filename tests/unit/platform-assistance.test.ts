import { describe, expect, it } from "vitest";
import { assistanceTimeLeft, formatSiret, assistanceDuration, pairAssistanceVisits } from "@/lib/platform/assistance";
import { cleanAssistanceReason } from "@/lib/platform/texte";

/** Audit admin, lot 2 (v0.528) : temps restant, motif, historique des assistances. */
describe("assistance ALTAIR", () => {
  const t0 = new Date("2026-12-17T10:00:00Z");
  const at = (min: number) => new Date(t0.getTime() + min * 60_000);

  it("temps restant en mots, alerte sous 10 minutes (AD-13)", () => {
    expect(assistanceTimeLeft(at(102), t0)).toEqual({ label: "1 h 42 restantes", soon: false, over: false });
    expect(assistanceTimeLeft(at(120), t0).label).toBe("2 h 00 restantes");
    expect(assistanceTimeLeft(at(8), t0)).toEqual({ label: "8 min restantes", soon: true, over: false });
    expect(assistanceTimeLeft(new Date(t0.getTime() + 30_000), t0).label).toBe("1 min restante");
    expect(assistanceTimeLeft(at(-1), t0)).toEqual({ label: "Terminée", soon: true, over: true });
  });

  it("motif : une ligne, 200 caractères, vide → rien (AD-14)", () => {
    expect(cleanAssistanceReason("  a\n\tb  ")).toBe("a b");
    expect(cleanAssistanceReason("   ")).toBeNull();
    expect(cleanAssistanceReason(undefined)).toBeNull();
    expect(cleanAssistanceReason("x".repeat(300))).toHaveLength(200);
  });

  it("historique : début et fin associés, session expirée sans durée, plus récent d'abord (AD-12)", () => {
    const v = pairAssistanceVisits([
      { action: "platform.assistance_start", at: at(0), adminName: "Jonas", accountId: "u1", reason: "planning" },
      { action: "platform.assistance_end", at: at(12), adminName: "Jonas", accountId: "u1", reason: null },
      { action: "platform.assistance_start", at: at(60), adminName: "Jonas", accountId: "u2", reason: null },
      { action: "platform.assistance_end", at: at(5), adminName: "Jonas", accountId: "u9", reason: null },
    ]);
    expect(v).toHaveLength(2);
    expect(v[0]).toMatchObject({ accountId: "u2", minutes: null, endedAt: null });
    expect(v[1]).toMatchObject({ accountId: "u1", minutes: 12, reason: "planning" });
  });

  it("une session expirée la veille ne capte pas la fin d'aujourd'hui", () => {
    const v = pairAssistanceVisits([
      { action: "platform.assistance_start", at: at(-800), adminName: "Jonas", accountId: "u1", reason: null },
      { action: "platform.assistance_start", at: at(0), adminName: "Jonas", accountId: "u1", reason: "planning" },
      { action: "platform.assistance_end", at: at(3), adminName: "Jonas", accountId: "u1", reason: null },
    ]);
    expect(v.map((x) => x.minutes)).toEqual([3, null]);
    expect(v[0]!.reason).toBe("planning");
  });

  it("SIREN et SIRET lisibles", () => {
    expect(formatSiret("123456789")).toBe("123 456 789");
    expect(formatSiret("12345678900012")).toBe("123 456 789 00012");
    expect(formatSiret("abc")).toBe("abc");
  });
});

describe("durée d'une assistance (C14-052)", () => {
  const now = new Date("2026-12-24T10:00:00Z");
  const at = (min: number) => new Date(now.getTime() - min * 60_000);
  it("une visite sans fin n'est dite fermée qu'après 2 h", () => {
    expect(assistanceDuration({ startedAt: at(300), minutes: 12 }, now)).toBe("12 min");
    expect(assistanceDuration({ startedAt: at(20), minutes: null }, now)).toContain("Pas encore quittée");
    expect(assistanceDuration({ startedAt: at(130), minutes: null }, now)).toContain("Fermée au bout de 2 h");
  });
});
