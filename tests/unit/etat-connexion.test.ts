import { describe, expect, it } from "vitest";
import { lineState, metaLineState } from "@/lib/modules/etat-connexion";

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

describe("Facebook et Instagram : accès à renouveler (C07-217)", () => {
  const page = (renewal: { expired: boolean } | null, state = "connected") => ({ state, renewal });
  it("la liste dit la même chose que le détail", () => {
    expect(metaLineState([page(null)]).label).toBe("Connecté");
    expect(metaLineState([page({ expired: false }), page(null)]).label).toBe("À renouveler");
    expect(metaLineState([page({ expired: true }), page(null)]).label).toBe("En erreur");
    expect(metaLineState([page(null, "awaiting")]).label).toBe("À relier");
  });
});
