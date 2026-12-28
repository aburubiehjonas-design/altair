/** Envoi du mois à la comptable et contrôle des bulletins : limites et phrases écrites à la main (tour 161). */
import { describe, expect, it } from "vitest";
import {
  VARIABLE_FIELDS,
  absenceDays,
  absenceRanges,
  compareWithPrevious,
  defaultCloseMonth,
  diffVariables,
  monthBounds,
  monthLabel,
  visibleFields,
  type VariableRow,
} from "@/lib/team/month-close";
import { comparePayslip, expectedFrom, fmtCheck, numbersOf, readPayslip } from "@/lib/team/payslip-check";

const vide = () => Object.fromEntries(VARIABLE_FIELDS.map((f) => [f.key, ""])) as VariableRow["values"];
const ligne = (id: string, name: string, v: Partial<VariableRow["values"]> = {}): VariableRow => ({
  employeeId: id,
  name,
  team: "Salle",
  values: { ...vide(), ...v },
});

describe("dates d'absence", () => {
  it("plages : jours qui se suivent, dans le désordre, en double, à cheval sur deux mois ou deux années", () => {
    expect(absenceRanges([])).toBe("");
    expect(absenceRanges(["2026-12-03", "2026-12-01", "2026-12-02", "2026-12-01", "2026-12-15"])).toBe(
      "du 01/12 au 03/12, le 15/12",
    );
    expect(absenceRanges(["2026-12-31", "2027-01-01", "2027-01-03"])).toBe("du 31/12 au 01/01, le 03/01");
    expect(absenceRanges(["2027-02-28", "2027-03-01"])).toBe("du 28/02 au 01/03");
  });

  it("demi-journées : dites une fois si toutes sont pareilles, jour par jour sinon", () => {
    const j = (jour: number, part: string) => ({ date: `2026-12-0${jour}`, part });
    expect(absenceDays([j(1, "matin"), j(2, "matin")])).toBe("du 01/12 au 02/12, matin");
    expect(absenceDays([j(1, "apres_midi")])).toBe("le 01/12, après-midi");
    expect(absenceDays([j(1, "matin"), j(1, "apres_midi")])).toBe("le 01/12");
    expect(absenceDays([j(1, "journee"), j(2, "journee")])).toBe("du 01/12 au 02/12");
    expect(absenceDays([j(1, "journee"), j(5, "matin"), j(3, "matin"), j(7, "apres_midi")])).toBe(
      "le 01/12, le 03/12, le 05/12, le 07/12, matin seulement le 03/12, 05/12, après-midi seulement le 07/12",
    );
  });
});

describe("mois et colonnes", () => {
  it("nom, bornes et mois proposé", () => {
    expect(Array.from({ length: 12 }, (_, i) => monthLabel(`2026-${String(i + 1).padStart(2, "0")}`))).toEqual(
      "janvier février mars avril mai juin juillet août septembre octobre novembre décembre"
        .split(" ")
        .map((m) => `${m} 2026`),
    );
    expect([monthBounds("2026-12").last, monthBounds("2026-04").last]).toEqual(["2026-12-31", "2026-04-30"]);
    expect(monthBounds("2026-01").first).toBe("2026-01-01");
    expect(["2027-01-10", "2027-01-11", "2026-03-31"].map(defaultCloseMonth)).toEqual([
      "2026-12",
      "2027-01",
      "2026-03",
    ]);
  });

  it("les cinq colonnes de montants sont réservées, les autres jamais", () => {
    const vues = visibleFields(false).map((f) => f.key);
    expect(VARIABLE_FIELDS.map((f) => f.key).filter((k) => !vues.includes(k))).toEqual([
      "acompte",
      "saisie",
      "primes",
      "transport",
      "mutuelle",
    ]);
    expect(visibleFields(true)).toHaveLength(VARIABLE_FIELDS.length);
  });

  it("jours d'un forfait jamais comptés à l'envoi : rien n'a changé ; comptés puis modifiés, si", () => {
    const { joursForfait: _, ...ancien } = vide();
    const avant = [{ ...ligne("a", "Eva"), values: ancien as VariableRow["values"] }];
    expect(diffVariables(avant, [ligne("a", "Eva", { joursForfait: "18" })], true)).toEqual([]);
    expect(diffVariables([ligne("a", "Eva")], [ligne("a", "Eva", { joursForfait: "18" })], true)).toEqual([
      {
        employeeId: "a",
        name: "Eva",
        field: "joursForfait",
        label: "Jours travaillés (forfait en jours)",
        before: "",
        after: "18",
      },
    ]);
  });

  it("changements rangés par nom, avec le nom d'aujourd'hui", () => {
    const d = diffVariables(
      [ligne("z", "Zoé", { heures: "1,00" }), ligne("e", "Eva")],
      [ligne("z", "Zoé", { heures: "2,00" }), ligne("e", "Élodie", { heures: "3,00" })],
      true,
    );
    expect(d.map((c) => c.name)).toEqual(["Élodie", "Zoé"]);
  });
});

describe("comparaison avec le mois précédent", () => {
  const cles = (avant: VariableRow[], apres: VariableRow[]) =>
    compareWithPrevious("e1", "2026-12", "2026-11", avant, apres, true);
  const heures = (a: string, b: string) =>
    cles([ligne("a", "Eva", { heures: a })], [ligne("a", "Eva", { heures: b })]).map((c) => c.detail);

  it("heures : 20 h et 40 % d'écart, les deux à la fois, en plus comme en moins", () => {
    expect(heures("50,00", "70,00")).toEqual(["Eva (50,00 h → 70,00 h)"]);
    expect(heures("50,00", "30,00")).toEqual(["Eva (50,00 h → 30,00 h)"]);
    expect(heures("49,00", "68,99")).toEqual([]);
    expect(heures("51,00", "71,00")).toEqual([]);
    expect(heures("0,00", "151,67")).toEqual([]);
    expect(heures("", "151,67")).toEqual([]);
    expect(heures("forfait", "151,67")).toEqual([]);
  });

  it("chaque constat mène à la bonne page, au bon mois", () => {
    const absent = compareWithPrevious("e1", "2026-12", "2026-11", null, [ligne("a", "Eva")], true)[0]!;
    expect(absent.href).toBe("/rh/fin-de-mois?e=e1&mois=2026-11");
    const c = cles(
      [
        ligne("a", "Eva", { heures: "151,67", mutuelle: "Adhésion", saisie: "50,00 €" }),
        ligne("b", "Tom"),
        ligne("c", "Max", { mouvement: "Sorties les 12/11, 30/11" }),
      ],
      [ligne("a", "Eva", { heures: "80,00" })],
    );
    expect(c.map((x) => [x.key, x.severity, x.href])).toEqual([
      ["variable-disparue", "orange", "/rh/fin-de-mois?e=e1&mois=2026-11"],
      ["salarie-disparu", "orange", "/equipe?e=e1"],
      ["heures-ecart", "bleu", "/pointeuse/paie?e=e1&m=2026-12"],
    ]);
    expect(c[0]!.detail).toBe(
      "Eva : saisie sur salaire (le mois dernier : 50,00 €) ; Eva : mutuelle (le mois dernier : Adhésion)",
    );
    expect(c[1]!.detail).toBe("Tom : ni heures ni variable ce mois-ci, et aucune sortie enregistrée");
  });

  it("six lignes citées, les suivantes comptées", () => {
    const gens = (nb: number, h: string) =>
      Array.from({ length: nb }, (_, i) => ligne(`p${i}`, `P${i}`, { heures: h }));
    const detail = (nb: number) => cles(gens(nb, "100,00"), gens(nb, "50,00"))[0]!.detail;
    expect(detail(6)).toMatch(/P5 \(100,00 h → 50,00 h\)$/);
    expect(detail(7)).toMatch(/P5 \(100,00 h → 50,00 h\) et 1 autre$/);
    expect(detail(8)).toMatch(/ et 2 autres$/);
  });
});

describe("contrôle des bulletins", () => {
  const TITRE = "BULLETIN DE PAIE ".padEnd(100, "x");
  const lu = (...l: string[]) =>
    Object.fromEntries(Object.entries(readPayslip([TITRE, ...l].join("\n")).found).map(([k, v]) => [k, v!.total]));

  it("80 caractères au moins, espaces non comptés, pour dire qu'un bulletin se lit", () => {
    expect(readPayslip("x ".repeat(79)).readable).toBe(false);
    expect(readPayslip("x ".repeat(80)).readable).toBe(true);
  });

  it("nombres : signe devant ou derrière, milliers à point ou à espace, colonnes collées", () => {
    expect(numbersOf("1.234,56 300,00- -12 1 234 567,8 151.67").map((d) => d.toFixed(2))).toEqual([
      "1234.56",
      "-300.00",
      "-12.00",
      "1234567.80",
      "151.67",
    ]);
  });

  it("un nombre seul : au plus 100 heures, un nombre entier de repas", () => {
    expect(lu("Heures supplémentaires 100,00")).toEqual({ heuresSup: "100.00" });
    expect(lu("Heures supplémentaires 100,01")).toEqual({});
    expect(lu("Avantage nourriture 22,50")).toEqual({});
    expect(lu("Acompte 0,00")).toEqual({});
  });

  it("le calcul nombre × taux est reconnu à cinq centimes près", () => {
    // 22 × 4,39 = 96,58 : 96,63 est à cinq centimes, 96,64 à six. Un prix n'est alors jamais pris pour un nombre de repas (C12-323).
    expect(lu("Avantage nourriture 4,39 22,00 96,63")).toEqual({ repas: "22.00" });
    expect(lu("Avantage nourriture 4,39 22,00 96,64")).toEqual({});
    expect(lu("Avantage nourriture 4,39 22,00")).toEqual({});
    expect(lu("Avantage nourriture 22 4,39")).toEqual({ repas: "22.00" });
    // Un demi-repas confirmé par le calcul reste lu.
    expect(lu("Avantage nourriture 22,50 4,39 98,78")).toEqual({ repas: "22.50" });
  });

  it("valeurs attendues : signe retiré de l'acompte, zéros et textes ignorés, milliers du transport", () => {
    expect(expectedFrom({ repas: "0", acompte: "0,00 €", primes: "", transport: "à vérifier", sup10: "0,00" })).toEqual(
      {},
    );
    expect(expectedFrom({ acompte: "-300,00 €", transport: "Navigo 1 234,50 €" })).toEqual({
      acompte: "300.00",
      transport: "1234.50",
    });
    expect(
      expectedFrom({ contratMaj: "1,00", sup10: "2,00", sup20: "4,00", sup50: "8,00", comp10: "1,50", comp25: "3,00" }),
    ).toEqual({ heuresSup: "15.00", heuresComp: "4.50" });
  });

  it("lu sans être envoyé : repas, transport et acompte seulement ; un centime est un écart", () => {
    const bulletin = readPayslip(
      [
        TITRE,
        "Avantage nourriture 22 4,39 96,58",
        "Remboursement Navigo 45,40",
        "Acompte 300,00",
        "Prime de Noël 120,00",
        "Heures supplémentaires 4,00",
        "Heures complémentaires 2,00",
      ].join("\n"),
    );
    const c = comparePayslip(bulletin, null);
    expect(c.verdict).toBe("a_verifier");
    expect(c.items.map((i) => [i.key, i.label, i.unit, i.sent, i.read, i.status])).toEqual([
      ["repas", "Repas (avantage en nature)", "nombre", null, "22.00", "en_plus"],
      ["transport", "Transport (part employeur)", "euros", null, "45.40", "en_plus"],
      ["acompte", "Acompte", "euros", null, "300.00", "en_plus"],
    ]);
    expect(c.items[0]!.lines).toEqual(["Avantage nourriture 22 4,39 96,58"]);
    const envoye = { repas: "22", transport: "45,40 €", acompte: "300,00 €" };
    expect(comparePayslip(bulletin, envoye).verdict).toBe("conforme");
    const ecart = comparePayslip(bulletin, { ...envoye, transport: "45,41 €", primes: "120,00 €" });
    expect(ecart.items.map((i) => i.status)).toEqual(["ok", "ecart", "ok", "ok"]);
  });

  it("affichage d'un nombre qui n'est pas entier", () => {
    expect(fmtCheck("22.50", "nombre")).toBe("22,50");
    expect(fmtCheck("22.00", "heures")).toBe("22,00 h");
  });
});
