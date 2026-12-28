/** Dossier de contrôle URSSAF : phrase exacte de chaque pièce, écrite à la main. Données fictives (tour 161). */
import { describe, expect, it } from "vitest";
import {
  addMonths,
  employeePieces,
  isPackInspector,
  mergeHirePieces,
  monthEnd,
  packGaps,
  packInspectorLabel,
  packMonths,
  packSummary,
  periodLabel,
  permitRequired,
  pieceLabel,
  registerGaps,
  type PackEmployeeInput,
  type PieceCheck,
  type PieceCode,
} from "@/lib/team/inspection-pack";

const base: PackEmployeeInput = {
  contractKind: "cdi",
  hiredOn: "2026-09-01",
  registerGaps: [],
  dpae: { file: false, status: null, declaredOn: null, reference: null },
  contract: { signed: false, pending: false, file: false },
  months: [],
  permit: { nationality: "française", type: null, expiry: null, validFrom: null, pending: false, copy: false },
  medical: { lastVisit: null, nextDue: null, file: false },
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  today: "2026-12-13",
};
const dit = (code: PieceCode, over: Partial<PackEmployeeInput>) => {
  const p = employeePieces({ ...base, ...over }).find((x) => x.code === code)!;
  return `${p.status} | ${p.detail}`;
};

describe("période", () => {
  it("douze mois au plus, mois en cours compris", () => {
    expect(packMonths("2026-01", "2026-12", "2026-12-13")).toHaveLength(12);
    expect(packMonths("2025-12", "2026-12", "2026-12-13")).toBe("12 mois au plus par dossier.");
    expect(packMonths("2026-12", "2026-12", "2026-12-01")).toEqual(["2026-12"]);
    expect(packMonths("2026-11", "2026-13", "2026-12-01")).toBe("Période invalide.");
    expect([addMonths("2026-12", 1), addMonths("2026-01", -1), addMonths("2026-10", 0)]).toEqual([
      "2027-01",
      "2025-12",
      "2026-10",
    ]);
    expect([monthEnd("2026-12"), monthEnd("2027-02")]).toEqual(["2026-12-31", "2027-02-28"]);
  });
  it("« de » ou « d' » selon le mois", () => {
    expect(periodLabel("2026-11", "2026-11")).toBe("novembre 2026");
    expect(periodLabel("2026-10", "2026-12")).toBe("d'octobre 2026 à décembre 2026");
    expect(periodLabel("2026-08", "2026-09")).toBe("d'août 2026 à septembre 2026");
    expect(periodLabel("2026-01", "2026-02")).toBe("de janvier 2026 à février 2026");
  });
  it("contrôleurs et nationalités", () => {
    expect(["urssaf", "inspection_travail", "autre"].map(isPackInspector)).toEqual([true, true, false]);
    expect(packInspectorLabel("inspection_travail")).toBe("Inspection du travail");
    expect(packInspectorLabel("autre")).toBe("autre");
    expect(
      [" Italienne ", "norvégienne", "andorrane", "saint-marinaise", "  ", "brésilienne"].map(permitRequired),
    ).toEqual(["non", "non", "inconnu", "inconnu", "inconnu", "oui"]);
  });
});

describe("chaque pièce dit ce qui manque", () => {
  it("registre et DPAE", () => {
    expect(dit("registre", {})).toBe("ok | Toutes les mentions sont sur la fiche");
    expect(dit("registre", { contractKind: "dirigeant" })).toBe("na | Dirigeant : pas au registre du personnel");
    const d = base.dpae;
    expect(dit("dpae", {})).toBe("manquant | Aucune DPAE pour l'embauche du 01/09/2026");
    expect(dit("dpae", { dpae: { ...d, status: "enregistree", declaredOn: "2026-08-30", reference: "X1" } })).toBe(
      "alerte | Déclarée le 30/08/2026 (n° X1), accusé à ranger",
    );
    expect(dit("dpae", { dpae: { ...d, status: "enregistree" } })).toBe("alerte | Déclarée le ?, accusé à ranger");
    expect(dit("dpae", { dpae: { ...d, status: "non_concernee_declaree" } })).toBe(
      "ok | Déclarée non concernée par l'établissement",
    );
    expect(dit("dpae", { shared: { hires: 3, dpae: 2, contract: 1 } })).toBe(
      "alerte | 2 fichiers rangés pour 3 embauches : vérifiez celle du 01/09/2026",
    );
    expect(dit("dpae", { contractKind: "stage" })).toBe("na | Stage : pas de DPAE");
  });
  it("contrat", () => {
    const c = base.contract;
    expect(dit("contrat", {})).toBe("manquant | Aucun contrat signé dans ALTAIR");
    for (const k of ["apprentissage", "professionnalisation"])
      expect(dit("contrat", { contractKind: k })).toBe(
        "manquant | Cerfa signé à déposer (« Contrat et avenant signés »)",
      );
    expect(dit("contrat", { contract: { ...c, signed: true } })).toBe("ok | Signé électroniquement");
    expect(dit("contrat", { contract: { ...c, file: true } })).toBe("ok | Exemplaire signé déposé");
    expect(dit("contrat", { contract: { ...c, pending: true } })).toBe(
      "alerte | Envoyé, en attente de la signature du salarié",
    );
    expect(dit("contrat", { shared: { hires: 3, dpae: 2, contract: 1 } })).toBe(
      "alerte | 1 fichier rangé pour 3 embauches : vérifiez celle du 01/09/2026",
    );
  });
  it("planning signé et heures relevées ; les mois sans planning ne comptent pas", () => {
    const m = (month: string, signature: string, daysMissing = 0, planned = true) => ({
      month,
      signature,
      daysMissing,
      planned,
    });
    const deux = (a: string, b: string) => [m("2026-10", a, 1), m("2026-11", b), m("2026-12", "aucun", 9, false)];
    expect(dit("planning", { months: deux("signe", "signe") })).toBe("ok | 2 mois signés");
    expect(dit("planning", { months: [m("2026-11", "signe")] })).toBe("ok | 1 mois signé");
    expect(dit("planning", { months: deux("signe", "partiel") })).toBe("alerte | Non signé : novembre 2026");
    expect(dit("planning", { months: deux("non_signe", "partiel") })).toBe(
      "manquant | Non signé : octobre 2026, novembre 2026",
    );
    expect(dit("presence", { months: deux("signe", "signe") })).toBe(
      "alerte | 1 jour prévu sans pointage ni heures validées",
    );
    expect(dit("presence", { months: [m("2026-10", "signe", 1), m("2026-11", "signe", 1)] })).toBe(
      "alerte | 2 jours prévus sans pointage ni heures validées",
    );
    expect(dit("presence", { months: [m("2026-11", "signe")] })).toBe("ok | Chaque jour prévu est pointé ou validé");
    expect(dit("planning", { contractKind: "dirigeant", months: deux("signe", "signe") })).toMatch(/^na/);
  });
  it("titre de travail : chaque étape, à un jour près", () => {
    const titre = (over: Partial<NonNullable<PackEmployeeInput["permit"]>>, reste: Partial<PackEmployeeInput> = {}) =>
      dit("titre", {
        permit: {
          nationality: "marocaine",
          type: "Carte de résident",
          expiry: "2030-01-01",
          validFrom: null,
          pending: false,
          copy: true,
          ...over,
        },
        ...reste,
      });
    expect(titre({})).toBe("ok | Valable jusqu'au 01/01/2030, copie déposée");
    expect(titre({ expiry: null })).toBe("alerte | Date de fin de validité à renseigner");
    expect(titre({ expiry: "2026-11-29" })).toBe("manquant | Expirée le 29/11/2026");
    expect(titre({ expiry: "2026-11-30" })).toMatch(/^ok/);
    expect(titre({ validFrom: "2026-11-02" })).toBe(
      "alerte | Valable seulement depuis le 02/11/2026 : joindre le titre précédent",
    );
    expect(titre({ validFrom: "2026-11-01" })).toMatch(/^ok/);
    expect(titre({ validFrom: "2026-11-10" }, { hiredOn: "2026-11-10" })).toMatch(/^ok/);
    expect(titre({ copy: false })).toMatch(/^alerte \| Valable jusqu'au 01\/01\/2030, copie à déposer/);
    expect(titre({ nationality: "monégasque", type: null })).toBe(
      "alerte | Nationalité à vérifier avec un professionnel",
    );
    expect(titre({ nationality: null, type: null })).toBe("alerte | Nationalité à renseigner sur la fiche");
    expect(titre({}, { contractKind: "dirigeant" })).toBe("na | Dirigeant : pas d'autorisation de travail salarié");
  });
  it("visite médicale : première, suivante, dépassée, sans objet", () => {
    const v = (over: Partial<NonNullable<PackEmployeeInput["medical"]>>, reste: Partial<PackEmployeeInput> = {}) =>
      dit("visite", { medical: { lastVisit: null, nextDue: null, file: false, ...over }, ...reste });
    // 90 jours après l'embauche : le 1er septembre donne le 30 novembre, le 14 septembre le 13 décembre (aujourd'hui).
    expect(v({})).toBe("manquant | Attendue au plus tard le 30/11/2026 : date à renseigner sur la fiche");
    expect(v({}, { hiredOn: "2026-09-14" })).toBe("alerte | À faire au plus tard le 13/12/2026");
    expect(v({}, { leftOn: "2026-11-30" })).toBe("na | Parti avant la date limite du 30/11/2026");
    expect(v({}, { leftOn: "2026-12-01" })).toMatch(/^manquant/);
    expect(v({}, { contractKind: "stage" })).toBe("na | Stage");
    expect(v({}, { contractKind: "extra", hiredOn: "2026-12-01" })).toBe("na | Extra de moins de 3 mois");
    expect(v({ file: true })).toBe("ok | Justificatif déposé");
    expect(v({ lastVisit: "2026-09-20" })).toBe("ok | Faite le 20/09/2026");
    expect(v({ lastVisit: "2026-09-20", nextDue: "2026-12-12" })).toBe(
      "alerte | Prochaine visite prévue le 12/12/2026, dépassée",
    );
    expect(v({ lastVisit: "2026-09-20", nextDue: "2026-12-13" })).toMatch(/^ok/);
    expect(v({ lastVisit: "2021-12-12" })).toBe(
      "alerte | Faite le 12/12/2021, à refaire au plus tard le 12/12/2026, dépassé",
    );
  });
});

describe("plusieurs embauches, résumé et liste à faire", () => {
  const p = (code: PieceCode, status: PieceCheck["status"], detail = ""): PieceCheck => ({ code, status, detail });
  it("la plus en retard des embauches l'emporte ; au-delà d'une, les dates sont citées, quatre au plus", () => {
    const h = (hiredOn: string, status: PieceCheck["status"]) => ({
      hiredOn,
      pieces: [p("dpae", status, hiredOn), p("registre", status, hiredOn)],
    });
    expect(mergeHirePieces([h("2026-12-01", "ok"), h("2026-11-01", "manquant")])).toEqual([
      p("dpae", "manquant", "2026-11-01"),
      p("registre", "ok", "2026-12-01"),
    ]);
    expect(mergeHirePieces([h("2026-12-01", "alerte"), h("2026-11-01", "manquant")])[0]).toEqual(
      p("dpae", "manquant", "2 embauches à vérifier : 01/11/2026, 01/12/2026"),
    );
    const n = (k: number) =>
      mergeHirePieces(Array.from({ length: k }, (_, i) => h(`2026-0${k - i}-01`, "alerte")))[0]!.detail;
    expect(n(4)).toBe("4 embauches à vérifier : 01/01/2026, 01/02/2026, 01/03/2026, 01/04/2026");
    expect(n(5)).toBe("5 embauches à vérifier : 01/01/2026, 01/02/2026, 01/03/2026, 01/04/2026…");
  });
  it("taux arrondi vers le bas, dirigeant hors du compte, pièces sans objet ignorées", () => {
    const rows = [
      { pieces: [p("registre", "ok"), p("dpae", "ok"), p("contrat", "manquant"), p("titre", "na")] },
      { pieces: [p("registre", "na"), p("visite", "reserve")] },
    ];
    expect(packSummary(rows)).toEqual({ employees: 1, ready: 2, total: 3, pct: 66, missing: 1, toCheck: 0 });
    expect(packSummary([])).toEqual({ employees: 0, ready: 0, total: 0, pct: 100, missing: 0, toCheck: 0 });
  });
  it("à faire : manquant d'abord, puis l'ordre des pièces, puis le nom", () => {
    const l = packGaps([
      { id: "z", name: "Zoé", pieces: [p("registre", "alerte"), p("contrat", "manquant"), p("dpae", "manquant")] },
      { id: "e", name: "Élie", pieces: [p("contrat", "manquant"), p("visite", "ok")] },
    ]);
    expect(l.map((x) => [x.name, x.label])).toEqual([
      ["Zoé", pieceLabel("dpae")],
      ["Élie", "Contrat de travail signé"],
      ["Zoé", "Contrat de travail signé"],
      ["Zoé", "Registre unique du personnel"],
    ]);
  });
  it("mentions du registre manquantes", () => {
    expect(registerGaps({ birthDate: null, nationality: null, gender: null, position: " " })).toEqual([
      "date de naissance",
      "nationalité",
      "sexe",
      "emploi",
    ]);
    expect(registerGaps({ birthDate: "x", nationality: "x", gender: "x", position: "x" })).toEqual([]);
  });
});
