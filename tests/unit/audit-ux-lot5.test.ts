import { describe, expect, it } from "vitest";
import { splitServices } from "@/lib/home/briefing";

describe("audit UX lot 5 : briefing du service (F1)", () => {
  it("compte les shifts du midi (avant 14 h), du soir et à pourvoir", () => {
    expect(
      splitServices([
        { startTime: "09:30", endTime: "14:30", employeeId: "a" },
        { startTime: "11:00", endTime: "15:00", employeeId: "b" },
        { startTime: "18:30", endTime: "23:00", employeeId: "c" },
        { startTime: "15:00", endTime: "22:00", employeeId: "d" },
        { startTime: "18:30", endTime: "23:00", employeeId: null },
      ]),
    ).toEqual({ midi: 2, soir: 2, open: 1, away: 0 });
  });

  it("une personne absente n'est jamais comptée présente ; deux shifts au même service comptent une fois", () => {
    const shifts = [
      { startTime: "09:30", endTime: "14:30", employeeId: "a" },
      { startTime: "12:00", endTime: "15:00", employeeId: "a" },
      { startTime: "11:00", endTime: "15:00", employeeId: "b" },
      { startTime: "18:30", endTime: "23:00", employeeId: "b" },
      { startTime: "18:30", endTime: "23:00", employeeId: "c" },
      { startTime: "18:30", endTime: "23:00", employeeId: "d", noShow: true },
    ];
    const absences = [
      { employeeId: "b", part: "matin" },
      { employeeId: "c", part: "journee" },
      { employeeId: "a", part: "apres_midi" },
    ];
    expect(splitServices(shifts, absences)).toEqual({ midi: 1, soir: 1, open: 0, away: 3 });
  });

  it("journée continue : comptée aux deux services ; une demi-journée d'absence n'en retire qu'un", () => {
    const day = { startTime: "11:00", endTime: "23:00", employeeId: "a" };
    expect(splitServices([day])).toEqual({ midi: 1, soir: 1, open: 0, away: 0 });
    expect(splitServices([day], [{ employeeId: "a", part: "matin" }])).toEqual({ midi: 0, soir: 1, open: 0, away: 1 });
    // Fin après minuit, journée courte, arrivée en milieu d'après-midi.
    expect(splitServices([{ startTime: "12:00", endTime: "00:30", employeeId: "a" }])).toMatchObject({
      midi: 1,
      soir: 1,
    });
    expect(splitServices([{ startTime: "09:30", endTime: "17:30", employeeId: "a" }])).toMatchObject({
      midi: 1,
      soir: 0,
    });
    expect(splitServices([{ startTime: "14:30", endTime: "23:00", employeeId: "a" }])).toMatchObject({
      midi: 0,
      soir: 1,
    });
  });
});
