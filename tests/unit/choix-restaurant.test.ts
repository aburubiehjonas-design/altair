import { describe, expect, it } from "vitest";
import { establishmentFromQuery, rememberedEstablishment, withCookie } from "@/lib/web/establishment-choice";

/** Audit UX lot 2c (UX-10) : un restaurant choisi dans une page devient le choix de tous les modules. */
describe("Un seul choix du restaurant", () => {
  it("« ?e= » : seulement un identifiant d'établissement ou « all »", () => {
    expect(establishmentFromQuery("550A7771-2FAA-4A7D-A792-86E682ADC5AB")).toBe("550a7771-2faa-4a7d-a792-86e682adc5ab");
    expect(establishmentFromQuery("all")).toBe("all");
    for (const v of [null, "", "tous", "1; path=/", "550a7771-2faa-4a7d-a792"])
      expect(establishmentFromQuery(v)).toBeNull();
  });
  it("le témoin est remplacé, les autres gardés ; la valeur n'est lue que si l'établissement est accessible", () => {
    expect(withCookie("a=1; altair_etablissement=old; b=2", "altair_etablissement", "new")).toBe(
      "a=1; b=2; altair_etablissement=new",
    );
    expect(withCookie(null, "altair_etablissement", "all")).toBe("altair_etablissement=all");
    expect(rememberedEstablishment("x", ["y"])).toBeNull();
  });
});
