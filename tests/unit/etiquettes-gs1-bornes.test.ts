/** Étiquettes GS1 des cartons : longueurs, dates et séparateurs aux limites de la norme (tour 161). */
import { describe, expect, it } from "vitest";
import { lireGs1, uniteDuCarton } from "@/lib/stock/gs1";

const GS = "\u001d";
// Clé calculée à la main : 1301762042200 donne 3×(1+0+7+2+4+2+0) + (3+1+6+0+2+0) = 60, donc 0.
const CARTON = "13017620422000";
const FIN = "1727011510AB12";
const LU = { gtin: null, dlc: "2027-01-15", lot: "AB12" };

describe("découpage d'une étiquette", () => {
  it("chaque identifiant de longueur fixe est sauté exactement à sa longueur", () => {
    const fixes: [string, number][] = [
      ["00", 18],
      ["11", 6],
      ["12", 6],
      ["13", 6],
      ["16", 6],
      ["20", 2],
    ];
    for (const [ai, n] of fixes) expect(lireGs1(ai + "9".repeat(n) + FIN), ai).toEqual(LU);
    expect(lireGs1(`02${CARTON}${FIN}`)).toEqual({ ...LU, gtin: CARTON });
    // Poids et mesures, de 310x à 369x.
    expect(lireGs1(`3103000125${FIN}`)).toEqual(LU);
    expect(lireGs1(`3692000125${FIN}`)).toEqual(LU);
  });

  it("chaque identifiant de longueur variable va jusqu'à son maximum, pas un caractère de plus", () => {
    const variables: [string, number][] = [
      ["21", 20],
      ["30", 8],
      ["37", 8],
      ["240", 30],
      ["241", 30],
      ["250", 30],
      ["251", 30],
      ["400", 30],
      ["7030", 30],
    ];
    for (const [ai, n] of variables) {
      expect(lireGs1(`${ai}${"5".repeat(n)}${GS}${FIN}`), ai).toEqual(LU);
      expect(lireGs1(`${ai}${"5".repeat(n + 1)}${GS}${FIN}`), `${ai} trop long`).toBeNull();
    }
    expect(lireGs1(`1727011510${"A".repeat(20)}`)?.lot).toBe("A".repeat(20));
    expect(lireGs1(`1727011510${"A".repeat(21)}`)).toBeNull();
    // Identifiant sans valeur : étiquette illisible.
    expect(lireGs1(`${GS}10${GS}17270115`)).toBeNull();
  });

  it("une valeur coupée ou avec une lettre rend l'étiquette illisible ; un identifiant inconnu garde ce qui précède", () => {
    expect(lireGs1(`01${CARTON}1727011`)).toBeNull();
    expect(lireGs1(`01${CARTON}1727O115`)).toBeNull();
    expect(lireGs1(`01${CARTON}1727011599XYZ`)).toEqual({ gtin: CARTON, dlc: "2027-01-15", lot: null });
  });

  it("sans séparateur, un lot suivi d'une autre donnée n'est pas rendu", () => {
    const lot = (v: string) => lireGs1(`01${CARTON}10${v}`)?.lot;
    for (const colle of ["AB11270115", "AB17270115", "AB3712", "AB3103000125", "AB3603000125", "AB21SERIE"])
      expect(lot(colle), colle).toBeNull();
    for (const sur of ["AB18270115", "17270115", "AB38000", "AB3703000125X", "AB21"]) expect(lot(sur), sur).toBe(sur);
    // Avec un séparateur dans le code, la même suite est bien la fin du lot.
    expect(lireGs1(`01${CARTON}10AB3712${GS}17270115`)?.lot).toBe("AB3712");
  });
});

describe("dates, produit et marque", () => {
  it("dates : bornes du mois, année bissextile, jour 00", () => {
    const dlc = (v: string) => lireGs1(`01${CARTON}17${v}`)?.dlc;
    expect(dlc("270100")).toBe("2027-01-31");
    expect(dlc("271231")).toBe("2027-12-31");
    expect(dlc("270229")).toBeNull();
    expect(dlc("280229")).toBe("2028-02-29");
    expect(dlc("280200")).toBe("2028-02-29");
    expect(dlc("270431")).toBeNull();
    expect(dlc("270015")).toBeNull();
    expect(dlc("271315")).toBeNull();
  });

  it("la DLC passe avant la DDM, quel que soit leur ordre ; seule, la DDM sert", () => {
    expect(lireGs1(`01${CARTON}1527033117270115`)?.dlc).toBe("2027-01-15");
    expect(lireGs1(`01${CARTON}15270331`)?.dlc).toBe("2027-03-31");
    // Date de production : jamais prise pour une date limite.
    expect(lireGs1(`01${CARTON}11270331`)?.dlc).toBeNull();
  });

  it("16 caractères au moins sans marque ; toute marque GS1 suffit pour un code court", () => {
    expect(lireGs1("1727011510ABCDE")).toBeNull();
    expect(lireGs1("1727011510ABCDEF")).toEqual({ gtin: null, dlc: "2027-01-15", lot: "ABCDEF" });
    for (const m of ["]C1", "]d2", "]Q3", "]e0", GS]) {
      expect(lireGs1(`${m}10L1`), m).toEqual({ gtin: null, dlc: null, lot: "L1" });
      expect(lireGs1(`${m}17270115`), m).toEqual({ gtin: null, dlc: "2027-01-15", lot: null });
    }
    // Ni date ni lot : rien à dire, même avec la marque.
    expect(lireGs1("]C12012")).toBeNull();
    // Sans marque, une date seule ou un lot seul peut être un code interne.
    expect(lireGs1("1127011517270115")).toBeNull();
  });

  it("texte entre parenthèses : espaces retirés, clé du produit vérifiée", () => {
    expect(lireGs1(`(01) ${CARTON} (17) 270115 (10) L 1 `)).toEqual({ gtin: CARTON, dlc: "2027-01-15", lot: "L 1" });
    expect(lireGs1("(01)13017620422001(17)270115")).toBeNull();
    expect(lireGs1("(01)1301762042200(17)270115")).toBeNull();
    expect(lireGs1("(1)270115")).toBeNull();
  });

  it("unité du carton : premier chiffre de 1 à 8", () => {
    expect(uniteDuCarton(CARTON)).toBe("3017620422003");
    expect(uniteDuCarton(`8${CARTON.slice(1)}`)).toBe("3017620422003");
    expect(uniteDuCarton(`0${CARTON.slice(1)}`)).toBeNull();
    expect(uniteDuCarton(CARTON.slice(1))).toBeNull();
  });
});
