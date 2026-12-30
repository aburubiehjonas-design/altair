import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { annoncerIssue, attendreIssue, proposerNotifications, RECUES, SANS_REPONSE } from "@/lib/notify/app-permission";

const J = 24 * 3600 * 1000;
const NOW = Date.parse("2026-12-30T10:00:00Z");

describe("autorisation des notifications dans l'appli (tour 229)", () => {
  it("propose au premier lancement, jamais après un accord ou un refus du téléphone", () => {
    expect(proposerNotifications("prompt", null, NOW)).toBe(true);
    expect(proposerNotifications("granted", null, NOW)).toBe(false);
    expect(proposerNotifications("denied", null, NOW)).toBe(false);
  });
  it("« Plus tard » : la question revient après deux semaines, pas avant", () => {
    expect(proposerNotifications("prompt", String(NOW - J), NOW)).toBe(false);
    expect(proposerNotifications("prompt-with-rationale", String(NOW - 15 * J), NOW)).toBe(true);
  });
  it("ancienne réponse gardée (« 1 ») ou illisible : on n'insiste pas", () => {
    expect(proposerNotifications("prompt", "1", NOW)).toBe(false);
    expect(proposerNotifications("prompt", "oui", NOW)).toBe(false);
  });

  describe("issue de l'enregistrement", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("window", new EventTarget());
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });
    it("rend la réponse annoncée par le pont", async () => {
      const p = attendreIssue();
      annoncerIssue({ ok: true, message: RECUES });
      expect(await p).toEqual({ ok: true, message: RECUES });
    });
    it("sans réponse, ne promet pas de notification", async () => {
      const p = attendreIssue(12_000);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(await p).toEqual({ ok: false, message: SANS_REPONSE });
    });
  });
});
