import { describe, expect, it } from "vitest";
import {
  READINESS_COLOR,
  READINESS_COLOR_LABEL,
  READINESS_FORMULA,
  readinessScore,
  APPLICABILITY_LABEL,
  DPAE_STATE_LABEL,
  DATE_STATE_LABEL,
  HR_REMINDER_DAYS,
  ITEM_STATE_LABEL,
  dpaeState,
  evaluateApplicability,
  hrAlertText,
  itemState,
  medicalDueState,
  obligationDisplay,
  profileFlags,
  workPermitState,
  type ObligationLike,
  type RegulatoryProfile,
} from "@/lib/compliance/rules";

const empty: RegulatoryProfile = {
  onSite: null,
  takeaway: null,
  delivery: null,
  seatingCapacity: null,
  erpCategory: null,
  erpType: null,
  headcountDeclared: null,
  alcoholLicence: null,
  terrace: null,
  music: null,
  cameras: null,
  fryer: null,
  minorsEmployed: null,
  foreignWorkers: null,
  franchise: null,
  notes: null,
};
const est = { kind: "restaurant", idcc: null as string | null };
const pending: ObligationLike = {
  code: "SOC-DPAE",
  title: "DPAE",
  sourceStatus: "a_documenter",
  sourceReference: null,
  sourceUrl: null,
  verifiedAt: null,
  validationStatus: "non_validee",
  validatorName: null,
  validatorQuality: null,
  validatedOn: null,
  legalDelayText: "texte de délai saisi par erreur",
  active: false,
};
const validated: ObligationLike = {
  ...pending,
  sourceStatus: "documentee",
  sourceReference: "Texte de référence",
  sourceUrl: "https://exemple.invalid/texte",
  verifiedAt: "2026-11-20",
  validationStatus: "validee_par_professionnel",
  validatorName: "Me Exemple",
  validatorQuality: "avocate",
  validatedOn: "2026-11-21",
  legalDelayText: "délai saisi par le professionnel",
  active: true,
};
const plus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const T = "2026-11-29";

describe("applicabilité (proposée, jamais « obligatoire »)", () => {
  it("règle absente : à confirmer", () => {
    expect(evaluateApplicability(null, est, profileFlags(null, { activeContracts: 0 }))).toBe("a_confirmer");
  });
  it("terrasse inconnue, non, oui", () => {
    const rule = { requires: ["terrace"] };
    expect(evaluateApplicability(rule, est, profileFlags({ ...empty, terrace: null }, { activeContracts: 0 }))).toBe(
      "a_confirmer",
    );
    expect(evaluateApplicability(rule, est, profileFlags({ ...empty, terrace: false }, { activeContracts: 0 }))).toBe(
      "non_concerne",
    );
    expect(evaluateApplicability(rule, est, profileFlags({ ...empty, terrace: true }, { activeContracts: 0 }))).toBe(
      "probable",
    );
  });
  it("IDCC : correspond, ne correspond pas, non renseigné", () => {
    const rule = { idcc: ["1979"] };
    const f = profileFlags(empty, { activeContracts: 1 });
    expect(evaluateApplicability(rule, { kind: "restaurant", idcc: "1979" }, f)).toBe("probable");
    expect(evaluateApplicability(rule, { kind: "restaurant", idcc: "1501" }, f)).toBe("non_concerne");
    expect(evaluateApplicability(rule, est, f)).toBe("a_confirmer");
  });
  it("type d'établissement et seuil d'effectif (jamais tranché par le comptage ALTAIR)", () => {
    const f = profileFlags(empty, { activeContracts: 3 });
    expect(evaluateApplicability({ kinds: ["bar"] }, est, f)).toBe("non_concerne");
    expect(evaluateApplicability({ kinds: ["restaurant"] }, est, f)).toBe("probable");
    expect(evaluateApplicability({ minHeadcount: 1 }, est, f)).toBe("a_confirmer");
  });
  it("salariés : contrats actifs ALTAIR ou effectif déclaré", () => {
    expect(profileFlags(null, { activeContracts: 0 }).employees).toBeNull();
    expect(profileFlags(null, { activeContracts: 2 }).employees).toBe(true);
    expect(profileFlags({ ...empty, headcountDeclared: 4 }, { activeContracts: 0 }).employees).toBe(true);
    expect(profileFlags({ ...empty, headcountDeclared: 0 }, { activeContracts: 0 }).employees).toBe(false);
    expect(profileFlags({ ...empty, headcountDeclared: 0 }, { activeContracts: 1 }).employees).toBe(true);
  });
  it("licence et ERP", () => {
    expect(profileFlags({ ...empty, alcoholLicence: "aucune" }, { activeContracts: 0 }).alcohol_licence).toBe(false);
    expect(profileFlags({ ...empty, alcoholLicence: "inconnue" }, { activeContracts: 0 }).alcohol_licence).toBeNull();
    expect(profileFlags({ ...empty, alcoholLicence: "licence_4" }, { activeContracts: 0 }).alcohol_licence).toBe(true);
    expect(profileFlags({ ...empty, erpCategory: "5" }, { activeContracts: 0 }).erp_known).toBe(true);
    expect(profileFlags(empty, { activeContracts: 0 }).erp_known).toBeNull();
  });
  it("aucun libellé d'applicabilité ne dit « obligatoire »", () => {
    for (const l of Object.values(APPLICABILITY_LABEL)) expect(l.toLowerCase()).not.toContain("obligatoire");
  });
});

describe("présentation d'une obligation", () => {
  it("non validée : jamais exigée, badge « À valider », pas de délai même s'il est rempli", () => {
    const d = obligationDisplay(pending);
    expect(d.requirement).toBe(false);
    expect(d.badge).toBe("À valider par un professionnel");
    expect(d.delayText).toBeNull();
    expect(d.sourceText).toBe("Source à documenter");
    expect(d.urlText).toBe("URL à documenter");
    expect(d.verifiedText).toBe("Non vérifiée sur la source officielle");
  });
  it("active sans validation : pas une exigence", () => {
    expect(obligationDisplay({ ...pending, active: true }).requirement).toBe(false);
  });
  it("validée mais inactive : badge du validateur, pas d'exigence ni de délai", () => {
    const d = obligationDisplay({ ...validated, active: false });
    expect(d.requirement).toBe(false);
    expect(d.badge).toBe("Validée par Me Exemple, avocate, le 21/11/2026");
    expect(d.delayText).toBeNull();
  });
  it("validée et active : exigence, source et date de vérification", () => {
    const d = obligationDisplay(validated);
    expect(d.requirement).toBe(true);
    expect(d.sourceText).toBe("Texte de référence");
    expect(d.verifiedText).toBe("Vérifiée le 20/11/2026 sur la source officielle");
    expect(d.delayText).toBe("délai saisi par le professionnel");
  });
});

describe("état d'un élément pour l'établissement", () => {
  const doc = (expiresOn: string | null, archivedAt: Date | null = null) => ({
    expiresOn,
    reminderDays: 30,
    archivedAt,
  });
  it("par défaut : non vérifiable", () => {
    expect(itemState(null, null, T)).toBe("non_verifiable");
    expect(itemState({ status: "verifie" }, null, T)).toBe("non_verifiable");
  });
  it("vérifié, échéance proche, échue, archivée, non applicable", () => {
    expect(itemState({ status: "verifie" }, doc(null), T)).toBe("verifie");
    expect(itemState({ status: "verifie" }, doc(plus(T, 60)), T)).toBe("verifie");
    expect(itemState({ status: "verifie" }, doc(plus(T, 10)), T)).toBe("echeance_proche");
    expect(itemState({ status: "verifie" }, doc(plus(T, -1)), T)).toBe("echu");
    expect(itemState({ status: "verifie" }, doc(null, new Date()), T)).toBe("justificatif_archive");
    expect(itemState({ status: "non_applicable_declare" }, null, T)).toBe("non_applicable_declare");
  });
  it("le mot « conforme » n'apparaît dans aucun libellé", () => {
    for (const l of [
      ...Object.values(ITEM_STATE_LABEL),
      ...Object.values(DPAE_STATE_LABEL),
      ...Object.values(DATE_STATE_LABEL),
      ...Object.values(APPLICABILITY_LABEL),
    ])
      expect(l.toLowerCase()).not.toContain("conforme");
  });
});

describe("suivi RH sur les dates saisies", () => {
  it("rappel ALTAIR à 30 jours, bornes J-31, J-30, J0, J+1", () => {
    expect(HR_REMINDER_DAYS).toBe(30);
    for (const f of [workPermitState, medicalDueState]) {
      expect(f(plus(T, 31), T).state).toBe("a_venir");
      expect(f(plus(T, 30), T).state).toBe("proche");
      expect(f(T, T).state).toBe("proche");
      expect(f(plus(T, -1), T)).toEqual({ state: "depassee", days: -1 });
      expect(f(null, T)).toEqual({ state: "non_saisie", days: null });
    }
  });
  it("DPAE : enregistrée, déclarée non concernée, contrat commencé ou à venir", () => {
    expect(dpaeState({ startDate: T, dpaeStatus: "enregistree" }, T)).toBe("enregistree");
    expect(dpaeState({ startDate: T, dpaeStatus: "non_concernee_declaree" }, T)).toBe("non_concernee_declaree");
    expect(dpaeState({ startDate: T, dpaeStatus: null }, T)).toBe("non_enregistree_contrat_commence");
    expect(dpaeState({ startDate: plus(T, 1), dpaeStatus: null }, T)).toBe("non_enregistree_a_venir");
  });
  it("textes neutres : « date … saisie », aucun délai légal sans validation", () => {
    const w = hrAlertText("work_permit", workPermitState(plus(T, -3), T), pending);
    expect(w).toBe("Titre de travail : date de fin de validité saisie dépassée depuis 3 jours");
    expect(hrAlertText("work_permit", workPermitState(plus(T, 10), T), null)).toBe(
      "Titre de travail : date de fin de validité saisie dans 10 jours",
    );
    expect(hrAlertText("medical_visit", medicalDueState(plus(T, -1), T), pending)).toBe(
      "Visite médicale : date de prochaine visite saisie dépassée depuis 1 jour",
    );
    expect(hrAlertText("dpae", { state: "non_enregistree_contrat_commence", startDate: "2026-11-02" }, pending)).toBe(
      "Contrat commencé le 02/11/2026 : aucune DPAE enregistrée dans ALTAIR",
    );
    expect(hrAlertText("dpae", { state: "non_enregistree_contrat_commence", onPlanning: true }, pending)).toBe(
      "Un salarié est présent sur le planning mais aucune DPAE n'est enregistrée.",
    );
    for (const t of [w, hrAlertText("medical_visit", medicalDueState(plus(T, 5), T), pending)]) {
      expect(t).toMatch(/date .*saisie/);
      expect(t).not.toMatch(/Délai|délai légal|obligatoire|sanction/i);
    }
  });
  it("suffixe de délai : seulement pour une obligation validée ET active", () => {
    const s = workPermitState(plus(T, 10), T);
    expect(hrAlertText("work_permit", s, { ...validated, active: false })).not.toContain("Délai indiqué");
    expect(hrAlertText("work_permit", s, validated)).toBe(
      "Titre de travail : date de fin de validité saisie dans 10 jours. Délai indiqué par Me Exemple le 21/11/2026 : délai saisi par le professionnel",
    );
  });
});

describe("score de préparation (§15.1, v0.90)", () => {
  it("non calculé sans obligation retenue (jamais 0 ni 100)", () => {
    expect(readinessScore([])).toMatchObject({ computable: false, retained: 0 });
    expect(readinessScore(["non_applicable_declare"])).toMatchObject({ computable: false });
  });
  it("vert 1, orange 1/2, rouge et bleu 0, gris hors total ; arrondi à l'entier inférieur", () => {
    expect(readinessScore(["verifie", "verifie"])).toMatchObject({ computable: true, score: 100 });
    expect(readinessScore(["verifie", "echeance_proche", "non_verifiable", "non_applicable_declare"])).toMatchObject({
      score: 50,
      retained: 3,
    });
    expect(readinessScore(["verifie", "en_cours", "echu"])).toMatchObject({ score: 33 });
    expect(readinessScore(["justificatif_archive"])).toMatchObject({ score: 50, tally: { orange: 1 } });
  });
  it("code couleur du cahier des charges, sans le mot « conforme »", () => {
    expect(READINESS_COLOR).toMatchObject({
      verifie: "vert",
      echeance_proche: "orange",
      echu: "rouge",
      non_verifiable: "rouge",
      non_applicable_declare: "gris",
      en_cours: "bleu",
    });
    expect(Object.values(READINESS_COLOR_LABEL).join(" ").toLowerCase()).not.toContain("conforme");
    expect(READINESS_FORMULA).toMatch(/validées par un professionnel/);
  });
});
