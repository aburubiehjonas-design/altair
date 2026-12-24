import { describe, expect, it } from "vitest";
import { aLieu } from "@/lib/format/lieu";
import { planningWithdrawnMail, reservationCancelledMail } from "@/lib/mail/messages";

describe("« à » devant le nom d'un restaurant", () => {
  it.each([
    ["Le Bistrot du Port", "au Bistrot du Port"],
    ["LES HALLES", "aux HALLES"],
    ["La Table", "à La Table"],
    ["L'Ardoise", "à L'Ardoise"],
    ["Brasserie Martin", "à Brasserie Martin"],
    ["Leroy", "à Leroy"],
    ["Le", "à Le"],
  ])("%s : %s", (nom, dit) => expect(aLieu(nom)).toBe(dit));

  it("e-mails au client et au salarié", () => {
    const o = { name: "Zoé", day: "2026-12-24", time: "20:00", sender: "Équipe" };
    expect(reservationCancelledMail({ ...o, restaurant: "Le Bistrot" }).text).toContain(
      "Votre réservation au Bistrot du ",
    );
    expect(reservationCancelledMail({ ...o, restaurant: "La Table" }).text).toContain(
      "Votre réservation à La Table du ",
    );
    const w = { firstName: "Zoé", monday: "2026-12-21", sunday: "2026-12-27", sender: "Équipe" };
    expect(planningWithdrawnMail({ ...w, place: "Le Bistrot" }).subject).toMatch(/^Planning retiré au Bistrot : /);
  });
});
