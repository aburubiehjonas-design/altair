import { describe, expect, it } from "vitest";
import { changesLabel, firstShiftLabel, weekLines } from "@/lib/team/planning-notices";

const MON = "2026-12-28";
const shift = (date: string, startTime: string, endTime: string, breakMinutes = 0) => ({
  date,
  startTime,
  endTime,
  breakMinutes,
});

describe("alerte « planning modifié » : les nouveaux horaires se lisent sans ouvrir l'appli (tour 137)", () => {
  const lines = weekLines(
    MON,
    [
      shift("2026-12-29", "18:30", "23:00", 30),
      shift("2026-12-29", "11:00", "15:00"),
      shift("2026-12-31", "10:00", "14:00"),
      shift("2027-01-01", "10:00", "14:00"),
    ],
    [
      { date: "2026-12-30", kind: "maladie", part: "journee" },
      { date: "2026-12-31", kind: "conge_paye", part: "apres_midi" },
    ],
  );
  it("horaires du jour, coupure comprise, ou plus rien de prévu", () => {
    expect(changesLabel(["2026-12-28", "2026-12-29"], lines)).toBe(
      "lun. 28/12 (rien de prévu), mar. 29/12 (11:00 – 15:00, 18:30 – 23:00)",
    );
  });
  it("jamais le motif d'une absence : l'alerte s'affiche sur l'écran verrouillé", () => {
    expect(changesLabel(["2026-12-30", "2026-12-31"], lines)).toBe("mer. 30/12, jeu. 31/12");
  });
  it("planning publié : le premier service encore à venir (tour 138)", () => {
    expect(firstShiftLabel(lines, "2026-12-20")).toBe("Premier service : mar. 29/12 (11:00 – 15:00, 18:30 – 23:00).");
    expect(firstShiftLabel(lines, "2026-12-30")).toBe("Premier service : jeu. 31/12 (10:00 – 14:00).");
    expect(firstShiftLabel(lines, "2027-01-02")).toBe("");
    // Demi-journée d'absence (tour 259) : le service du soir reste le premier, sans dire le motif.
    const demi = [{ date: "2026-12-28", text: "18:00 – 23:00 (pause 30 min), Congé payé (matin)" }, ...lines.slice(1)];
    expect(firstShiftLabel(demi, "2026-12-28")).toBe("Premier service : lun. 28/12 (18:00 – 23:00).");
    // Publié en cours de journée (C16-364) : jamais un service déjà commencé.
    expect(firstShiftLabel(lines, "2026-12-29", "14:05")).toMatch(/^Premier service : mar\. 29\/12 \(18:30 – /);
    expect(firstShiftLabel(lines, "2026-12-29", "20:00")).toBe("Premier service : jeu. 31/12 (10:00 – 14:00).");
  });
  it("plus de trois jours : les jours seuls", () => {
    expect(changesLabel(["2026-12-28", "2026-12-29", "2026-12-30", "2027-01-01"], lines)).toBe(
      "lun. 28/12, mar. 29/12, mer. 30/12, ven. 01/01",
    );
  });
});
