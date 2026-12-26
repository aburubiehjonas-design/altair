/** Audit 360°, chantier 06, tour 71 : ce qu'on dit au dépanneur (C06-200). Données fictives. */
import { describe, expect, it } from "vitest";
import { callMessage, plateOf, smsHref } from "@/lib/maintenance/call";

const issue = {
  title: "Ne refroidit plus",
  equipmentName: "Frigo bar",
  equipmentKind: "refrigerateur",
  brand: "Marque Fictive",
  model: " F200 ",
  serialNumber: null,
  establishmentName: "Bistrot Fictif",
  address: "1 rue Fictive, 75000 Paris",
};

describe("appeler le dépanneur", () => {
  it("dit la plaque de l'équipement, sans inventer ce qui manque", () => {
    expect(plateOf(issue)).toBe("Marque Fictive, modèle F200");
    expect(plateOf({ brand: null, model: " ", serialNumber: null })).toBeNull();
    expect(callMessage(issue, false)).toBe(
      "Bonjour, ici Bistrot Fictif, 1 rue Fictive, 75000 Paris. Nous avons une panne : Frigo bar (Marque Fictive, modèle F200), Ne refroidit plus. Quand pouvez-vous passer ? Merci.",
    );
  });
  it("pour les locaux, seulement la panne", () => {
    expect(callMessage({ ...issue, equipmentName: "Locaux", title: "Fuite sous l'évier", address: null }, true)).toBe(
      "Bonjour, ici Bistrot Fictif. Nous avons une panne : Fuite sous l'évier. Quand pouvez-vous passer ? Merci.",
    );
  });
  it("un SMS part vers un mobile, jamais vers un fixe", () => {
    expect(smsHref("06 39 98 00 01", "Où & quand ?")).toBe("sms:0639980001?&body=O%C3%B9%20%26%20quand%20%3F");
    expect(smsHref("+33 (0)7 39 98 00 01", "a")).toBe("sms:+33739980001?&body=a");
    expect(smsHref("01 99 00 45 10", "a")).toBeNull();
    expect(smsHref("112", "a")).toBeNull();
  });
});
