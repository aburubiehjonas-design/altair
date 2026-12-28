import { describe, expect, it } from "vitest";
import { waitingText } from "@/components/team/my-space/waiting-text";

describe("Mon espace : une demande en attente dit quand elle est partie", () => {
  const sent = new Date("2026-12-10T23:30:00Z"); // 11 décembre à 0 h 30, heure de Paris
  it("jours à venir, ou dernier jour aujourd'hui : la date d'envoi seulement", () => {
    expect(waitingText(sent, "2026-12-28", new Date("2026-12-28T12:00:00Z"))).toEqual({
      text: "Envoyée le 11/12/2026",
      late: false,
    });
  });
  it("jours passés sans réponse : à qui en parler", () => {
    const w = waitingText(sent, "2026-12-27", new Date("2026-12-27T23:30:00Z"));
    expect(w.late).toBe(true);
    expect(w.text).toBe("Envoyée le 11/12/2026, date passée sans réponse : voyez avec votre responsable.");
  });
});
