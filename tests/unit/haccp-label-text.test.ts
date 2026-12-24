import { describe, expect, it } from "vitest";
import { parseLabelText } from "@/lib/haccp/label-text";

const T = "2026-12-14";
describe("Lot et DLC lus sur l'étiquette (H-11)", () => {
  it("étiquette de crème : DLC et lot avec mots-clés", () => {
    expect(parseLabelText("Crème fraîche 35 %\nÀ consommer jusqu'au : 28/12/2026\nLOT : 2634A12", T)).toEqual({
      lot: "2634A12",
      dlc: "2026-12-28",
      dateKind: "dlc",
    });
  });
  it("DLC courte et lot « L: »", () => {
    expect(parseLabelText("Poulet fermier DLC 20.12.26 L: 48213 poids 1,2 kg", T)).toEqual({
      lot: "48213",
      dlc: "2026-12-20",
      dateKind: "dlc",
    });
  });
  it("DDM reconnue comme telle", () => {
    expect(parseLabelText("A consommer de préférence avant le 31/05/2027 Lot n° FR-2209B", T)).toEqual({
      lot: "FR-2209B",
      dlc: "2027-05-31",
      dateKind: "ddm",
    });
  });
  it("sans mot-clé : une seule date future gardée, sinon rien", () => {
    expect(parseLabelText("Saumon 22/12/2026 Lot 77231", T).dlc).toBe("2026-12-22");
    expect(parseLabelText("Fab. 10/12/2026 22/12/2026 30/12/2026", T).dlc).toBeNull();
  });
  it("C01-125 : une date d'expédition ou d'emballage n'est jamais proposée comme DLC", () => {
    expect(parseLabelText("Saumon Expédié le 22/12/2026 Lot 77231", T)).toMatchObject({ dlc: null, dateKind: null });
    expect(parseLabelText("Date d'expédition : 16/12/2026\nDLC 20/12/2026", T).dlc).toBe("2026-12-20");
    expect(parseLabelText("Emballé le 15/12/2026 20/12/2026", T).dlc).toBe("2026-12-20");
    expect(parseLabelText("EXP. 20/12/2026", T)).toMatchObject({ dlc: "2026-12-20", dateKind: "dlc" });
    expect(parseLabelText("Date limite d'utilisation optimale : 31/05/2027", T).dateKind).toBe("ddm");
  });
  it("dates impossibles ou trop lointaines ignorées, lot sans chiffre ignoré", () => {
    expect(parseLabelText("DLC 31/02/2027 LOT ABCDEF", T)).toEqual({ lot: null, dlc: null, dateKind: null });
    expect(parseLabelText("DLC 01/01/2040", T).dlc).toBeNull();
    expect(parseLabelText("", T)).toEqual({ lot: null, dlc: null, dateKind: null });
  });
});
