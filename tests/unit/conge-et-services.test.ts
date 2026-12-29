import { describe, expect, it } from "vitest";
import { plannedText, shiftsDuring } from "@/lib/team/absence-overlap";
import { leaveRequestAdvice } from "@/lib/team/leave-holidays";

const s = (date: string, startTime: string, endTime: string, place: string | null = null) => ({
  date,
  startTime,
  endTime,
  place,
});
/** Tour 197 : services déjà prévus pendant une demande, et demandes en attente dans le solde. */
describe("demande de congé et services prévus", () => {
  const midi = s("2027-01-12", "10:00:00", "15:00:00"),
    soir = s("2027-01-12", "18:00:00", "01:00:00"),
    lendemain = s("2027-01-13", "10:00", "14:00", "Le Bistrot");
  const during = (part: string, endDate = "2027-01-12") =>
    shiftsDuring({ startDate: "2027-01-12", endDate, part }, [midi, soir, lendemain]);
  it("ne garde que la demi-journée demandée", () => {
    expect(during("journee")).toEqual([midi, soir]);
    expect(during("matin")).toEqual([midi]);
    expect(during("apres_midi")).toEqual([midi, soir]);
    expect(during("journee", "2027-01-13")).toHaveLength(3);
    expect(shiftsDuring({ startDate: "2027-01-13", endDate: "2027-01-13", part: "apres_midi" }, [lendemain])).toEqual(
      [],
    );
  });
  it("quatre services écrits, puis leur nombre", () => {
    expect(plannedText([soir, lendemain])).toBe("12/01 (18:00 – 01:00), 13/01 (10:00 – 14:00 au Bistrot)");
    expect(plannedText(Array.from({ length: 6 }, () => midi))).toMatch(/ et 2 autres$/);
  });
  it("le solde compte les demandes encore sans réponse", () => {
    const week = { part: "journee", startDate: "2027-01-11", endDate: "2027-01-16" };
    const left = { half: 14, text: "7 j" };
    expect(leaveRequestAdvice(week, "ouvrables", left)).toBeNull();
    expect(leaveRequestAdvice(week, "ouvrables", { ...left, waiting: 2 })).toBeNull();
    expect(leaveRequestAdvice(week, "ouvrables", { ...left, waiting: 4 })).toMatch(
      /^Avec vos demandes en attente \(2 jours de congés\)/,
    );
    expect(leaveRequestAdvice(week, "ouvrables", { half: 4, text: "2 j", waiting: 4 })).toMatch(/^C'est plus que/);
  });
});
