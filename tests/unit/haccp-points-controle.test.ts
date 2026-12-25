import { describe, expect, it } from "vitest";
import { lirePoints } from "@/lib/haccp/points-controle";

describe("points d'une liste de contrôle", () => {
  it("C01-245 : une ligne par point, « [photo] » à la fin exige une photo", () => {
    expect(lirePoints(" Mains lavées \r\n\r\nAlarme activée [Photo]\n[photo] au début")).toEqual([
      { label: "Mains lavées", photo: false },
      { label: "Alarme activée", photo: true },
      { label: "[photo] au début", photo: false },
    ]);
  });
  it("C01-245 : « [photo] » seul ne crée pas un point sans nom", () => {
    expect(lirePoints("[photo]\nSols propres")).toEqual([{ label: "Sols propres", photo: false }]);
  });
});
