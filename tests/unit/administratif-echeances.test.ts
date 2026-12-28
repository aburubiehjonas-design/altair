/** v0.897 (audit 360°, chantier 05) : étapes des rappels, documents encore en cours et ordre d'urgence. */
import { describe, expect, it } from "vitest";
import {
  reminderAdvice,
  reminderKey,
  reminderText,
  remindersOf,
  stillCurrent,
  alreadyFiled,
  stillValid,
  type DatedDoc,
} from "@/lib/administratif/echeances";
import {
  documentVerdict,
  toHandle,
  type AdminDoc,
  type PieceView,
} from "@/lib/services/administratif/administratif-board";
import { reminderMessage } from "@/lib/services/administratif/administratif-rappels";
import { categoryOf, defaultEnabled } from "@/lib/notify/catalog";

const T = "2026-12-23";
const dated = (o: Partial<DatedDoc> = {}): DatedDoc => ({
  title: "Contrat",
  party: null,
  checklistCode: "extincteurs",
  expiresOn: null,
  noticeOn: null,
  reminderDays: 60,
  ...o,
});
const doc = (o: Partial<AdminDoc> = {}): AdminDoc => ({
  ...dated(),
  id: "1",
  reference: null,
  fileName: "a.pdf",
  issuedOn: null,
  createdOn: "2026-12-01",
  sensitivity: "normal",
  size: 1,
  sha256: null,
  updatedVersion: 1,
  ...o,
});

describe("étapes d'un rappel", () => {
  it.each([
    ["2027-03-01", null], // 68 jours, délai de 60
    ["2027-02-21", "rappel"], // 60 jours
    ["2027-01-22", "j30"],
    ["2026-12-30", "j7"],
    ["2026-12-23", "j7"],
    ["2026-12-22", "passe"],
  ])("échéance %s : %s", (expiresOn, stage) => {
    expect(remindersOf({ expiresOn, noticeOn: null, reminderDays: 60 }, T).map((r) => r.stage)).toEqual(
      stage ? [stage] : [],
    );
  });
  it("délai 0 : rien avant le jour même", () => {
    expect(remindersOf({ expiresOn: "2026-12-24", noticeOn: null, reminderDays: 0 }, T)).toEqual([]);
    expect(remindersOf({ expiresOn: T, noticeOn: null, reminderDays: 0 }, T)).toHaveLength(1);
  });
  it("préavis : rappelé avant l'échéance, plus après elle ; une date corrigée change la clé", () => {
    const r = remindersOf({ expiresOn: "2027-12-31", noticeOn: "2027-01-10", reminderDays: 60 }, T);
    expect(r.map((x) => [x.kind, x.stage])).toEqual([["preavis", "j30"]]);
    expect(reminderText(r[0]!)).toBe("préavis à envoyer au plus tard le 10/01/2027");
    expect(
      remindersOf({ expiresOn: "2026-12-01", noticeOn: "2026-11-01", reminderDays: 60 }, T).map((x) => x.kind),
    ).toEqual(["echeance"]);
    expect(reminderKey(r[0]!)).not.toBe(reminderKey({ ...r[0]!, on: "2027-01-11" }));
  });
  it("textes", () => {
    expect(reminderText({ kind: "echeance", days: -1, on: "2026-12-22" })).toBe("expiré depuis le 22/12/2026");
    expect(reminderText({ kind: "echeance", days: 0, on: T })).toBe("expire aujourd'hui");
    expect(reminderText({ kind: "preavis", days: -2, on: "2026-12-21" })).toBe("date de préavis passée le 21/12/2026");
  });
});

describe("document dont la suite est déposée à côté", () => {
  it("l'ancien rapport ne compte plus, un autre prestataire compte toujours", () => {
    const old = dated({ expiresOn: "2026-01-01" }),
      next = dated({ expiresOn: "2027-06-01", checklistCode: "serie_extincteurs" });
    expect(stillCurrent([old, next])).toEqual([next]);
    const other = { ...next, party: "Autre société" };
    expect(stillCurrent([old, other])).toHaveLength(2);
    expect(stillCurrent([{ ...old, checklistCode: null }, next])).toHaveLength(2);
  });
});

describe("renouvellement en avance (C05-105)", () => {
  it("signale le fichier encore valable, seulement si le nouveau va plus loin", () => {
    const docs = [{ until: "2027-03-01" }, { until: "2027-01-14" }, {}];
    expect(stillValid(docs, "2028-01-14")).toHaveLength(2);
    expect(stillValid(docs, "2027-02-01")).toEqual([{ until: "2027-01-14" }]);
    expect(stillValid(docs, "2027-01-14")).toEqual([]);
    expect(stillValid(docs, "")).toEqual([]);
  });
});

describe("papier déjà là (C05-167)", () => {
  const docs = [{ issued: "2027-01-05", expires: "2028-01-04" }];
  const none = { same: [], newer: [] };
  it("mêmes dates : peut-être le même papier ; plus ancien : le bon reste en place", () => {
    expect(alreadyFiled(docs, { issuedOn: "2027-01-05", expiresOn: "2028-01-04" })).toEqual({ same: docs, newer: [] });
    expect(alreadyFiled(docs, { issuedOn: "2027-01-05", expiresOn: "" }).same).toEqual(docs);
    expect(alreadyFiled(docs, { issuedOn: "2026-01-05", expiresOn: "2027-01-04" })).toEqual({ same: [], newer: docs });
    expect(alreadyFiled([{ issued: "2027-01-05" }], { issuedOn: "2025-03-01", expiresOn: "" }).newer).toHaveLength(1);
  });
  it("papier plus récent, ou dates inconnues : rien à dire", () => {
    expect(alreadyFiled(docs, { issuedOn: "2028-01-02", expiresOn: "2029-01-04" })).toEqual(none);
    expect(alreadyFiled(docs, { issuedOn: "", expiresOn: "" })).toEqual(none);
    expect(alreadyFiled([{}], { issuedOn: "2027-01-05", expiresOn: "" })).toEqual(none);
  });
});

describe("état et ordre", () => {
  it("expiré, délai propre au document, préavis, échéance à indiquer", () => {
    expect(documentVerdict({}, [doc({ expiresOn: "2026-12-01" })], T)).toMatchObject({
      state: "manquant",
      badge: "Expiré",
      available: true,
    });
    expect(documentVerdict({}, [doc({ expiresOn: "2027-02-10" })], T)).toMatchObject({
      state: "verifier",
      detail: "Expire le 10/02/2027",
    });
    expect(documentVerdict({}, [doc({ expiresOn: "2027-02-10", reminderDays: 30 })], T).state).toBe("pret");
    expect(documentVerdict({}, [doc({ noticeOn: "2027-01-10" })], T).detail).toMatch(/^Préavis à envoyer/);
    expect(documentVerdict({ code: "assur" }, [doc()], T)).toMatchObject({
      state: "verifier",
      detail: "Échéance à indiquer",
    });
    expect(documentVerdict({ code: "kbis" }, [doc()], T).state).toBe("pret");
  });
  it("à traiter : expiré, bientôt, jamais déposé, puis le reste", () => {
    const p = (code: string, state: PieceView["state"], days: number | null) => ({ code, state, days }) as PieceView;
    expect(
      toHandle([
        p("reste", "verifier", null),
        p("absent", "manquant", null),
        p("loin", "verifier", 120),
        p("bientot", "verifier", 5),
        p("ok", "pret", null),
        p("expire", "manquant", -3),
      ]).map((x) => x.code),
    ).toEqual(["expire", "bientot", "absent", "loin", "reste"]);
  });
});

describe("notification", () => {
  const row = (id: string, title: string) => ({
    ...dated({ title, expiresOn: "2026-12-30" }),
    id,
    organizationId: "o",
    establishmentId: "e",
    establishment: "Brasserie Démo",
    sensitivity: "normal",
  });
  const due = (id: string, title: string) => ({
    doc: row(id, title),
    reminder: remindersOf({ expiresOn: "2026-12-30", noticeOn: null, reminderDays: 30 }, T)[0]!,
  });
  it("un document : nommé, avec son lien ; plusieurs : regroupés, cinq au plus en toutes lettres", () => {
    expect(reminderMessage([due("d1", "Bail")], "e")).toMatchObject({
      title: "Bail : expire le 30/12/2026",
      href: "/administratif/documents?e=e&doc=d1",
    });
    const many = reminderMessage(
      Array.from({ length: 7 }, (_, i) => due(`d${i}`, `Papier ${i}`)),
      "e",
    );
    expect(many.title).toBe("Brasserie Démo : 7 documents à renouveler");
    expect(many.body).toMatch(/Papier 4 .*, et 2 autres\.$/);
    expect(many.href).toContain("voir=traiter");
  });
  it("sujet réglable : cloche et téléphone d'office, e-mail au choix", () => {
    expect(categoryOf("document_echeance").code).toBe("papiers");
    expect(defaultEnabled("papiers", "in_app")).toBe(true);
    expect(defaultEnabled("papiers", "push")).toBe(true);
    expect(defaultEnabled("papiers", "email")).toBe(false);
  });
});

describe("papier expiré jamais remplacé, préavis (C05-145, C05-146)", () => {
  const on = (expiresOn: string, today: string) =>
    remindersOf({ expiresOn, noticeOn: null, reminderDays: 60 }, today)[0]!;
  it("un rappel à la date passée, puis un au début de chaque mois, le même jour pour tous", () => {
    const key = (day: string) => reminderKey(on("2027-09-30", day));
    expect(key("2027-10-01")).toBe("echeance:passe:2027-09-30");
    expect(key("2027-10-31")).toBe(key("2027-10-01"));
    expect(key("2027-11-01")).toBe("echeance:passe:2027-09-30:2027-11");
    expect(key("2027-11-30")).toBe(key("2027-11-01"));
    expect(key("2027-12-01")).not.toBe(key("2027-11-01"));
    // Expiré la veille du 1er : pas deux rappels en deux jours.
    expect(on("2027-10-31", "2027-11-01").again).toBeUndefined();
  });
  it("un préavis ne demande jamais de déposer un nouveau document", () => {
    const notice = (days: number) => reminderAdvice({ kind: "preavis", days });
    expect(notice(10)).toContain("envoyez votre préavis");
    expect(notice(-1)).toContain("Relisez le contrat");
    for (const d of [10, 0, -1]) expect(notice(d)).not.toContain("Déposez");
    expect(reminderAdvice({ kind: "echeance", days: 3 })).toContain("Déposez le nouveau document");
  });
});
