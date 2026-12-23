import { describe, expect, it } from "vitest";
import { nomFichier, sansAccent, trouve } from "@/lib/format/sans-accent";
import { nameKey, personKey } from "@/lib/imports/setup-files";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { matchPages, normalizeText } from "@/lib/team/payslip-split";
import { urssafText } from "@/lib/team/dpae-xml";
import { holderMatches } from "@/lib/team/transport";

const NOM = /[A-Z' .&-]/;

describe("noms étrangers (tour 13)", () => {
  it("les lettres barrées ou sans point deviennent la lettre simple", () => {
    expect(sansAccent("Łukasz Małek")).toBe("lukasz malek");
    expect(sansAccent("Đặng Işık Weiß Sørensen")).toBe("dang isik weiss sorensen");
    expect(trouve("Łukasz Małek", "lukasz")).toBe(true);
    expect(trouve("Lukasz", "Łukasz")).toBe(true);
  });

  it("la DPAE garde toutes les lettres du nom", () => {
    expect(urssafText("Łukasz", NOM)).toBe("LUKASZ");
    expect(urssafText("Đặng", NOM)).toBe("DANG");
    expect(urssafText("李伟", NOM)).toBe("");
  });

  it("deux personnes d'un autre alphabet ne sont pas prises pour la même", () => {
    expect(personKey("伟", "李")).not.toBe(personKey("芳", "王"));
    expect(personKey("Łukasz", "Małek")).toBe(personKey("LUKASZ", "malek"));
    expect(personKey("Léa-Marie", "O'Neil")).toBe(personKey("lea marie", "o neil"));
    expect(nameKey("上海食品")).not.toBe(nameKey("北京食品"));
  });

  it("le bulletin d'un nom polonais n'est plus rattaché à la page d'avant", () => {
    expect(normalizeText("Łukasz Małek")).toBe("LUKASZ MALEK");
    const c = (id: string, firstName: string, lastName: string) => ({
      id,
      firstName,
      lastName,
      birthName: lastName,
      nir: null,
    });
    const pages = ["Bulletin de paie Camille MARTIN salaire brut", "Bulletin de paie LUKASZ MALEK salaire brut"];
    const r = matchPages(pages, [c("a", "Camille", "Martin"), c("b", "Łukasz", "Małek")]);
    expect(r.map((x) => x.employeeId)).toEqual(["a", "b"]);
    expect(r[1]!.reason).toBe("nom");
  });

  it("titulaire du titre de transport et nom de fichier", () => {
    expect(holderMatches("MALEK LUKASZ", "Łukasz", "Małek")).toBe(true);
    expect(nomFichier("Łukasz-Lefèvre")).toBe("lukasz-lefevre");
    expect(nomFichier("李伟")).toBe("salarie");
  });

  it("« 35h30 » est lu dans le fichier importé", () => {
    expect(heuresSaisies("35h30")).toBe("35.5");
  });
});
