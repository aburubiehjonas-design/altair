/** Préavis et délais d'une fin de contrat (C02-236). Données fictives. */
import { describe, expect, it } from "vitest";
import { endReasonHint, noticePeriod, severanceMonths, type EndingContract } from "@/lib/team/notice-period";

const TODAY = "2026-12-27";
const cdi = (o: Partial<EndingContract> = {}): EndingContract => ({
  kind: "cdi",
  category: "employe",
  startDate: "2026-01-05",
  endDate: null,
  since: "2026-01-05",
  ...o,
});
const label = (reason: string, o: Partial<EndingContract> = {}) => noticePeriod(reason, cdi(o), TODAY)?.label;

describe("préavis HCR (art. 30)", () => {
  it("selon la catégorie, l'ancienneté et qui rompt", () => {
    const at = ["2026-10-01", "2026-06-27", "2024-12-27"];
    const row = (reason: string, category: string) => at.map((since) => label(reason, { category, since }));
    expect(row("demission", "employe")).toEqual(["8 jours", "15 jours", "1 mois"]);
    expect(row("licenciement", "employe")).toEqual(["8 jours", "1 mois", "2 mois"]);
    expect(row("retraite", "employe")).toEqual(["8 jours", "1 mois", "2 mois"]);
    expect(row("demission", "agent_maitrise")).toEqual(["15 jours", "1 mois", "2 mois"]);
    expect(row("licenciement", "cadre")).toEqual(["1 mois", "3 mois", "3 mois"]);
    expect(row("retraite", "cadre")).toEqual(["1 mois", "1 mois", "2 mois"]);
    // La veille des 6 mois et des 2 ans.
    expect(label("demission", { since: "2026-06-28" })).toBe("8 jours");
    expect(label("demission", { since: "2024-12-28" })).toBe("15 jours");
  });

  it("dernier jour, fin de mois comprise", () => {
    expect(noticePeriod("demission", cdi(), TODAY)?.until).toBe("2027-01-11");
    expect(noticePeriod("demission", cdi({ since: "2020-01-01" }), TODAY)?.until).toBe("2027-01-27");
    expect(noticePeriod("demission", cdi({ since: "2020-01-01" }), "2027-01-31")?.until).toBe("2027-02-28");
  });

  it("aucun préavis inventé : faute, autre contrat, autre motif", () => {
    expect(endReasonHint("faute_grave", cdi(), TODAY)).toBe("Pas de préavis pour ce motif.");
    expect(endReasonHint("autre", cdi(), TODAY)).toBeNull();
    expect(endReasonHint("demission", cdi({ kind: "apprentissage" }), TODAY)).toBeNull();
    expect(endReasonHint("licenciement", cdi({ category: "inconnue" }), TODAY)).toBeNull();
  });

  it("fin de l'essai : délai de chacun, sans prolonger l'essai (C02-327)", () => {
    const h = (startDate: string, kind = "cdi") => endReasonHint("fin_periode_essai", cdi({ kind, startDate }), TODAY);
    expect(h("2026-12-24")).toContain("24 heures avant si vous rompez l'essai (jusqu'au 28/12/2026), 24 heures si le");
    expect(h("2026-12-19")).toContain("48 heures avant si vous rompez l'essai (jusqu'au 29/12/2026), 48 heures si le");
    expect(h("2026-11-10", "cdd")).toContain(
      "2 semaines avant si vous rompez l'essai (jusqu'au 10/01/2027), 48 heures",
    );
    expect(h("2026-09-01")).toContain("1 mois avant si vous rompez l'essai (jusqu'au 27/01/2027)");
    expect(h("2027-01-04")).toBeNull();
    expect(h("2026-12-01", "apprentissage")).toBeNull();
    const trial = (trialEndDate: string | null) => endReasonHint("fin_periode_essai", cdi({ trialEndDate }), TODAY);
    expect(trial(null)).toContain("Aucune période d'essai notée");
    expect(trial("2026-12-26")).toContain("Essai noté jusqu'au 26/12/2026 : il est fini, sauf");
    expect(trial(TODAY)).toContain("Prévenir par écrit");
  });

  it("rupture conventionnelle : rétractation puis homologation, dimanches et fériés sautés", () => {
    // Signée le mardi 1er septembre 2026 : rétractation jusqu'au 16, demande le 17, 15 jours ouvrables, soit le 5 octobre.
    expect(endReasonHint("rupture_conventionnelle", cdi(), "2026-09-01")).toContain("avant le 06/10/2026 environ");
    // Signée le vendredi 4 : le 15e jour est un samedi, la rétractation va jusqu'au lundi 21 ; 15 jours ouvrables après le 22.
    expect(endReasonHint("rupture_conventionnelle", cdi(), "2026-09-04")).toContain("avant le 10/10/2026 environ");
    // Signée le 14 : le délai d'instruction finirait le samedi 17 octobre, il va jusqu'au lundi 19.
    expect(endReasonHint("rupture_conventionnelle", cdi(), "2026-09-14")).toContain("avant le 20/10/2026 environ");
  });

  it("CDD : un jour par semaine, 2 semaines au plus ; indemnité de fin sauf saisonnier", () => {
    const cdd = (o: Partial<EndingContract>) => cdi({ kind: "cdd", cddReason: "accroissement", ...o });
    expect(endReasonHint("demission", cdd({ startDate: "2026-12-01", endDate: "2027-01-05" }), TODAY)).toContain(
      "Préavis : 5 jours ouvrés, donc dernier jour vers le 04/01/2027",
    );
    expect(endReasonHint("demission", cdd({ endDate: "2027-12-31" }), TODAY)).toContain(
      "Préavis : 2 semaines, donc dernier jour vers le 10/01/2027",
    );
    // Lettre reçue juste avant le terme : le préavis ne prolonge pas le contrat.
    expect(endReasonHint("demission", cdd({ startDate: "2026-10-01", endDate: "2026-12-31" }), TODAY)).toContain(
      "dernier jour le 31/12/2026, comme prévu",
    );
    // Saison et extra sont aussi des contrats à durée déterminée.
    expect(endReasonHint("demission", cdd({ kind: "saisonnier", endDate: "2026-06-30" }), TODAY)).toContain(
      "2 semaines",
    );
    expect(endReasonHint("fin_cdd", cdd({ kind: "saisonnier", cddReason: null }), TODAY)).toContain("pas d'indemnité");
    expect(endReasonHint("fin_cdd", cdd({}), TODAY)).toContain("10 %");
    expect(endReasonHint("fin_cdd", cdd({ cddReason: "saisonnier" }), TODAY)).toContain("pas d'indemnité");
  });

  it("minimum légal de l'indemnité, en mois de salaire (C02-270)", () => {
    // Exemple de Service-Public F987 : 3 ans et 6 mois, 0,875 mois (1 312,50 € pour 1 500 €).
    expect(severanceMonths("2023-01-01", "2026-06-30")).toBe("0,87");
    expect(severanceMonths("2023-01-01", "2026-06-29")).toBe("0,85");
    // Dix ans puis douze : 2,5 mois, puis 1/3 par année.
    expect(severanceMonths("2016-01-01", "2025-12-31")).toBe("2,5");
    expect(severanceMonths("2014-01-01", "2025-12-31")).toBe("3,16");
    expect(severanceMonths("1986-01-01", "2025-12-31")).toBe("12,5");
    expect(severanceMonths("2022-01-01", "2025-12-31")).toBe("1");
    expect(severanceMonths("2026-12-20", "2026-12-27")).toBe("0");
  });

  it("licenciement : rien avant 8 mois, puis le minimum à la fin du préavis", () => {
    expect(endReasonHint("licenciement", cdi({ since: "2026-04-28" }), TODAY)).toContain("avant 8 mois d'ancienneté");
    // 8 mois le jour de la lettre, 9 à la fin du préavis d'un mois.
    expect(endReasonHint("licenciement", cdi({ since: "2026-04-27" }), TODAY)).toContain("au moins 0,18 mois");
    expect(endReasonHint("demission", cdi({ since: "2020-01-01" }), TODAY)).not.toContain("Indemnité");
    expect(endReasonHint("faute_grave", cdi({ since: "2020-01-01" }), TODAY)).not.toContain("Indemnité");
  });

  it("rupture conventionnelle : indemnité due même avant 8 mois", () => {
    expect(endReasonHint("rupture_conventionnelle", cdi({ since: "2026-10-01" }), TODAY)).toContain(
      "au moins 0,06 mois",
    );
  });
});
