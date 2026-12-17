import { describe, expect, it } from "vitest";
import { manageLink, selfCancelState } from "@/lib/reservations/self-cancel";

const at = new Date("2026-12-05T19:00:00Z");
const on = { enabled: true, minutes: 120 };

describe("annulation par le client", () => {
  it("possible jusqu'au délai, puis « trop tard » ; jamais pour une réservation passée ou annulée", () => {
    expect(selfCancelState({ status: "confirmee", startsAt: at }, on, new Date("2026-12-05T16:59:00Z"))).toMatchObject({
      canCancel: true,
    });
    expect(selfCancelState({ status: "confirmee", startsAt: at }, on, new Date("2026-12-05T17:01:00Z"))).toMatchObject({
      canCancel: false,
      reason: "trop_tard",
    });
    expect(
      selfCancelState(
        { status: "en_attente", startsAt: at },
        { enabled: false, minutes: 0 },
        new Date("2026-12-01T10:00:00Z"),
      ),
    ).toMatchObject({ canCancel: false, reason: "desactivee" });
    expect(selfCancelState({ status: "annulee", startsAt: at }, on, new Date("2026-12-01T10:00:00Z"))).toMatchObject({
      canCancel: false,
      reason: "deja_annulee",
    });
    expect(selfCancelState({ status: "arrivee", startsAt: at }, on, new Date("2026-12-01T10:00:00Z"))).toMatchObject({
      canCancel: false,
      reason: "passee",
    });
  });

  it("lien personnel seulement avec une adresse publique et un jeton valide", () => {
    const t = "a".repeat(64);
    expect(manageLink(t, { APP_URL: "https://altair.example.fr/" } as unknown as NodeJS.ProcessEnv)).toBe(
      `https://altair.example.fr/ma-reservation/${t}`,
    );
    expect(manageLink(t, {} as NodeJS.ProcessEnv)).toBeNull();
    expect(manageLink("../x", { APP_URL: "https://a.fr" } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});
