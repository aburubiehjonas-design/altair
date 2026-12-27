import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { lirePage } from "../lire-page";

vi.mock("@/app/reserver/[jeton]/actions", () => ({
  bookAction: vi.fn(),
  nextDayAction: vi.fn(),
  timesAction: vi.fn(),
}));
import type { Reservation } from "@/app/reserver/[jeton]/booking-etat";
import { ReservationFaite } from "@/app/reserver/[jeton]/booking-parties";

// Vu dans l'application le 27/12/2026 : réservé le 8 janvier pour 2, l'accusé disait « 6 personnes, 15 janvier à . ».
describe("réservation en ligne, choix changé pendant une attente", () => {
  it("l'accusé dit ce qui a été réservé, pas ce que le formulaire affiche depuis (C12-296)", () => {
    const r = {
      day: "2027-01-15",
      covers: 6,
      time: "",
      state: {
        status: "done",
        message: null,
        confirmed: true,
        envoye: { day: "2027-01-08", covers: 2, time: "19:30" },
      },
    } as Partial<Reservation> as Reservation;
    const page = renderToStaticMarkup(<ReservationFaite r={r} />);
    expect(page).toContain("2 personnes, vendredi 8 janvier à 19 h 30.");
    expect(page).not.toContain("15 janvier");
  });
  it("la prochaine date libre d'un ancien choix ne remplace pas le nouveau (C12-297)", () => {
    const code = lirePage("src/app/reserver/[jeton]/booking.tsx");
    const reponse = code.indexOf("await nextDayAction(");
    const garde = code.indexOf("if (choix.current !== `${day}|${covers}`) return;");
    expect(garde).toBeGreaterThan(reponse);
    expect(garde).toBeLessThan(code.indexOf("setDay(next.day)"));
  });
});
