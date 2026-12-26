/** Dates des e-mails lus par les clients : le premier du mois s'écrit « 1er » (audit 360°, C04-253). */
import { describe, expect, it } from "vitest";
import {
  reservationCancelledMail,
  reservationChangedMail,
  reservationConfirmedMail,
  reservationRequestedMail,
  waitlistOfferMail,
} from "@/lib/mail/messages";

const o = {
  name: "Camille",
  restaurant: "Le Bistrot",
  address: null,
  time: "20:30",
  covers: 2,
  request: null,
  phone: null,
  sender: "Le Bistrot",
};
const mails = [
  reservationConfirmedMail,
  reservationRequestedMail,
  reservationChangedMail,
  reservationCancelledMail,
  waitlistOfferMail,
];

describe("e-mails de réservation un premier du mois", () => {
  it("« vendredi 1er janvier » dans l'objet et dans le texte", () => {
    for (const mail of mails) {
      const m = mail({ ...o, day: "2027-01-01" });
      expect(m.subject).toContain("vendredi 1er janvier");
      expect(m.text).toContain("vendredi 1er janvier");
    }
  });
  it("les autres jours ne changent pas", () => {
    for (const mail of mails) {
      const m = mail({ ...o, day: "2027-01-21" });
      expect(m.subject + m.text).toContain("jeudi 21 janvier");
      expect(m.subject + m.text).not.toContain("1er");
    }
  });
});
