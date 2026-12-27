import { describe, expect, it } from "vitest";
import { textToHtml } from "@/lib/mail/layout";
import { reservationCancelledMail, reservationChangedMail } from "@/lib/mail/messages";
import { bookingLink, clientStatus, manageLink } from "@/lib/reservations/self-cancel";

const o = { name: "Durand", restaurant: "Le Bistrot", day: "2027-01-09", time: "20:00", sender: "Le Bistrot" };
const env = { APP_URL: "https://altair.test/" } as unknown as NodeJS.ProcessEnv;
const lien = manageLink("a".repeat(64), env)!;

describe("e-mails de réservation", () => {
  it("une demande modifiée reste une demande : jamais laissée pour confirmée", () => {
    const m = reservationChangedMail({
      ...o,
      covers: 4,
      pending: true,
      manageLink: lien,
      address: "1 rue Test, Paris",
    });
    expect(m.subject).toMatch(/^Demande de réservation modifiée/);
    expect(m.text).toContain("pas encore confirmée");
    const sure = reservationChangedMail({ ...o, covers: 4, manageLink: lien, address: "1 rue Test, Paris" });
    expect(sure.subject).toMatch(/^Réservation modifiée/);
    expect(sure.text).not.toContain("pas encore confirmée");
    for (const x of [m, sure]) {
      expect(x.text).toContain(lien);
      expect(x.text).toContain("1 rue Test, Paris");
    }
  });
  it("une demande refusée n'est pas une réservation annulée, et une autre date est proposée", () => {
    const page = bookingLink("jeton-public", env);
    expect(page).toBe("https://altair.test/reserver/jeton-public");
    const refus = reservationCancelledMail({ ...o, refused: true, bookingLink: page });
    expect(`${refus.subject} ${refus.text}`).not.toMatch(/annul/i);
    expect(refus.text).toContain(page);
    expect(reservationCancelledMail({ ...o, bookingLink: page }).text).toContain(page);
    // Page fermée : aucun lien mort.
    expect(bookingLink(null, env)).toBeNull();
    expect(reservationCancelledMail(o).text).not.toContain("/reserver/");
    expect(textToHtml(page!)).toContain("Choisir une autre date");
  });
  it("le client ne lit pas les mots de l'équipe", () => {
    expect(clientStatus("en_attente")).toBe("En attente de la réponse du restaurant");
    expect(clientStatus("en_attente", true)).toBe("Passée, sans réponse du restaurant");
    expect(["confirmee", "arrivee", "terminee", "no_show", "annulee"].map((x) => clientStatus(x))).toEqual([
      "Confirmée",
      "Passée",
      "Passée",
      "Passée",
      "Annulée",
    ]);
  });
});
