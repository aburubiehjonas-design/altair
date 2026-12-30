import { describe, expect, it } from "vitest";
import { planningMail } from "@/lib/mail/messages";
import { beforeTexts, changedDays, changesLabel, versionLines } from "@/lib/team/planning-notices";

const L = (date: string, text: string, avant?: string) => ({ date, text, ...(avant === undefined ? {} : { avant }) });
const LUN = "2026-12-28",
  MAR = "2026-12-29",
  MER = "2026-12-30";

describe("l'ancien horaire à côté du nouveau (tour 243)", () => {
  const told = [L(LUN, "10:00 – 15:00"), L(MAR, "18:00 – 23:00")];

  it("horaire changé, jour retiré, jour ajouté", () => {
    const now = [L(LUN, "11:00 – 15:00"), L(MER, "18:00 – 23:00")];
    const days = changedDays(told, now);
    const avant = beforeTexts(days, told, now, []);
    expect(avant).toEqual({ [LUN]: "10:00 – 15:00", [MAR]: "18:00 – 23:00", [MER]: "" });
    const kept = versionLines(now, avant);
    expect(kept).toEqual([
      L(LUN, "11:00 – 15:00", "10:00 – 15:00"),
      L(MAR, "", "18:00 – 23:00"),
      L(MER, "18:00 – 23:00", ""),
    ]);
    // Gardée ainsi, la version n'a pas de faux changement.
    expect(changedDays(kept, now)).toEqual([]);
  });

  it("alerte pas encore lue : l'« avant » reste ce qu'il avait lu, et disparaît si l'horaire y revient", () => {
    const kept = [L(LUN, "11:00 – 15:00", "10:00 – 15:00"), told[1]!];
    const now = [L(LUN, "12:00 – 15:00"), told[1]!];
    expect(beforeTexts([LUN], kept, now, [LUN])).toEqual({ [LUN]: "10:00 – 15:00" });
    expect(beforeTexts([LUN], kept, now, [])).toEqual({ [LUN]: "11:00 – 15:00" });
    expect(beforeTexts([LUN], kept, told, [LUN])).toEqual({});
    // Version gardée avant la mise en ligne : pas d'« avant » connu, rien n'est inventé.
    expect(beforeTexts([LUN], told, now, [LUN])).toEqual({});
  });

  it("alerte : deux jours au plus, jamais le motif d'une absence", () => {
    const now = [L(LUN, "11:00 – 15:00")];
    const avant = { [LUN]: "10:00 – 15:00", [MAR]: "18:00 – 23:00", [MER]: "Arrêt maladie" };
    expect(changesLabel([LUN, MAR], now, avant)).toBe(
      "lun. 28/12 (11:00 – 15:00, avant 10:00 – 15:00), mar. 29/12 (rien de prévu, avant 18:00 – 23:00)",
    );
    expect(changesLabel([MER], now, avant)).toBe("mer. 30/12 (rien de prévu)");
    expect(changesLabel([LUN, MAR, MER], now, avant)).not.toContain("avant");
  });

  it("e-mail : l'ancien horaire est écrit sur la ligne du jour", () => {
    const mail = planningMail({
      firstName: "Lou",
      monday: LUN,
      sunday: "2027-01-03",
      changed: true,
      lines: [L(LUN, "11:00 – 15:00")],
      total: "4h",
      link: null,
      sender: "ALTAIR",
      changedDays: [LUN, MAR],
      avant: { [LUN]: "10:00 – 15:00", [MAR]: "18:00 – 23:00" },
    });
    expect(mail.text).toContain("11:00 – 15:00 (modifié, avant 10:00 – 15:00)");
    expect(mail.text).toContain("plus de shift (modifié, avant 18:00 – 23:00)");
  });
});
