import { describe, expect, it } from "vitest";
import { lineState } from "@/lib/modules/etat-connexion";

const linked = { linked: true, error: false };
const none = { linked: false, error: false };
const refused = { linked: false, error: true };

describe("Réglages › Connexions : état d'une ligne (C08-179)", () => {
  it("un compte refusé est « En erreur », jamais « À relier » ni « 1 sur 2 »", () => {
    expect(lineState([refused]).label).toBe("En erreur");
    expect(lineState([none, refused]).label).toBe("En erreur");
    expect(lineState([linked, refused]).label).toBe("En erreur");
  });

  it("sinon le nombre d'établissements reliés", () => {
    expect(lineState([]).label).toBe("À relier");
    expect(lineState([none, none]).label).toBe("À relier");
    expect(lineState([linked, none]).label).toBe("1 sur 2");
    expect(lineState([linked, linked]).label).toBe("Connecté");
  });
});
