import { describe, expect, it } from "vitest";
import { tauxTape, temperatureTapee } from "@/lib/haccp/offline-queue";
import { signedTemperature, typedTemperature } from "@/components/haccp/temperature-input";
import { dlcTropLoin, parseTemperature } from "@/lib/haccp/rules";
import { traceSchema } from "@/lib/services/haccp/haccp-trace";

/** Tour 20 de l'appli HACCP : une valeur tapée autrement ne bloque pas l'écran et ne réclame pas une action pour rien. */
describe("saisies inhabituelles", () => {
  it("lit la même température que le serveur, avec ou sans unité", () => {
    for (const [tapee, lue] of [
      ["190 °C", 190],
      ["190°", 190],
      ["−18,5", -18.5],
      ["-18.5 °c", -18.5],
      ["— 18,5", -18.5],
      ["3", 3],
      ["- 18", -18],
      ["–18", -18],
      ["+4", 4],
    ] as const) {
      expect(temperatureTapee(tapee), tapee).toBe(lue);
      expect(parseTemperature(tapee), tapee).toBe(lue.toFixed(1));
    }
  });
  it("un tiret long garde le signe (C01-142)", () => {
    for (const v of ["–18", "—18", "- 18", "−18"]) {
      const t = typedTemperature(v, { neg: false, digits: "" });
      expect(signedTemperature(t.neg, t.digits), v).toBe("-18");
    }
  });
  it("une faute de frappe n'est pas une température hors plage", () => {
    for (const v of ["", "−", "9999", "301", "17O", "1.2.3"]) {
      expect(temperatureTapee(v), v).toBeNaN();
      expect(temperatureTapee(v) > 180, v).toBe(false);
      expect(() => parseTemperature(v), v).toThrow();
    }
  });
  it("lit un taux avec ou sans « % », jamais au-dessus de 100", () => {
    expect(tauxTape("26 %")).toBe(26);
    expect(tauxTape("24,5")).toBe(24.5);
    for (const v of ["", "250", "abc", "-3"]) expect(tauxTape(v), v).toBeNaN();
  });
  it("un champ vide dit quoi taper", () => {
    expect(() => parseTemperature(" ")).toThrow("tapez un nombre");
  });
  it("une faute d'année dans une DLC est refusée, une longue DDM passe", () => {
    const now = new Date("2026-12-24T10:00:00Z");
    expect(dlcTropLoin("2062-12-30", now)).toBe(true);
    expect(dlcTropLoin("2036-12-31", now)).toBe(false);
    expect(dlcTropLoin("2006-12-30", now)).toBe(true);
    expect(dlcTropLoin("2026-11-30", now)).toBe(false);
    const saisie = {
      establishmentId: "3629b7ff-79b6-4b64-b62f-f3b35807269e",
      productLabel: "Miel",
      usage: "reception",
    };
    const lire = (dlc: string) => traceSchema.safeParse({ ...saisie, dlc } as never);
    expect(lire("2062-12-30").error?.issues[0]?.message).toContain("vérifiez l'année");
    expect(lire(`${new Date().getUTCFullYear() + 3}-06-30`).success).toBe(true);
  });
  it("« 4, » sans décimale vaut 4", () => {
    expect(signedTemperature(false, "4,")).toBe("4");
    expect(signedTemperature(true, "18.")).toBe("-18");
    expect(signedTemperature(true, ",")).toBe("");
  });
});
