import { describe, expect, it } from "vitest";
import {
  DOC_CATEGORIES,
  canReadSensitivity,
  categorySensitivity,
  dueLabel,
  dueState,
  effectiveSensitivity,
  mustLogDownload,
  noticeLabel,
  noticeState,
  readableLevels,
} from "@/lib/business-docs/rules";
import { FILE_SENSITIVITY, managerCanReadFile } from "@/lib/team/file-rules";
import { ROLES } from "@/lib/auth/permissions";

describe("documents : échéances", () => {
  it("classe une échéance dépassée, proche ou lointaine selon le délai de rappel", () => {
    expect(dueState(null, 30, "2026-11-28")).toEqual({ state: "none", days: null });
    expect(dueState("2026-11-27", 30, "2026-11-28")).toEqual({ state: "expired", days: -1 });
    expect(dueState("2026-11-28", 0, "2026-11-28")).toEqual({ state: "soon", days: 0 });
    expect(dueState("2026-12-28", 30, "2026-11-28")).toEqual({ state: "soon", days: 30 });
    expect(dueState("2026-12-29", 30, "2026-11-28")).toEqual({ state: "ok", days: 31 });
    // Passage à l'heure d'hiver sans effet (dates UTC).
    expect(dueState("2027-03-30", 0, "2027-03-27").days).toBe(3);
  });
  it("formule l'échéance en français", () => {
    expect(dueLabel("expired", -3)).toBe("Échue depuis 3 jours");
    expect(dueLabel("soon", 0)).toBe("Échéance aujourd'hui");
    expect(dueLabel("soon", 1)).toBe("Échéance dans 1 jour");
    expect(dueLabel("none", null)).toBe("Sans échéance");
  });
});

describe("documents : sensibilité (v0.87)", () => {
  it("banque et impôts en accès restreint, bail/contrat/société confidentiels, le reste normal", () => {
    expect(categorySensitivity("banque")).toBe("restreint");
    expect(categorySensitivity("fiscal")).toBe("restreint");
    for (const c of ["bail", "contrat", "juridique"]) expect(categorySensitivity(c)).toBe("confidentiel");
    for (const c of ["assurance", "licence", "controle", "hygiene", "autre"])
      expect(categorySensitivity(c)).toBe("normal");
    expect(DOC_CATEGORIES.every((c) => ["normal", "confidentiel", "restreint"].includes(c.sensitivity))).toBe(true);
  });
  it("un document peut être relevé, jamais abaissé sous le niveau de sa catégorie", () => {
    expect(effectiveSensitivity("banque", "normal")).toBe("restreint");
    expect(effectiveSensitivity("bail", "normal")).toBe("confidentiel");
    expect(effectiveSensitivity("assurance", "restreint")).toBe("restreint");
    expect(effectiveSensitivity("assurance", "confidentiel")).toBe("confidentiel");
    expect(effectiveSensitivity("assurance", null)).toBe("normal");
    expect(effectiveSensitivity("assurance", "n'importe quoi")).toBe("normal");
  });
  it("accès par rôle : restreint pour direction et comptable seulement ; journal hors « normal »", () => {
    for (const r of ROLES) {
      expect(canReadSensitivity(r, "restreint")).toBe(["owner", "admin", "director", "accountant"].includes(r));
      expect(canReadSensitivity(r, "confidentiel")).toBe(
        ["owner", "admin", "director", "manager", "rh", "controller", "purchasing", "accountant", "viewer"].includes(r),
      );
    }
    expect(readableLevels("manager")).toEqual(["normal", "confidentiel"]);
    expect(readableLevels("chef")).toEqual([]);
    expect([mustLogDownload("normal"), mustLogDownload("confidentiel"), mustLogDownload("restreint")]).toEqual([
      false,
      true,
      true,
    ]);
  });
  it("fichiers salariés : la santé exige team.sensitive", () => {
    expect(FILE_SENSITIVITY.sante).toBe("restreint");
    expect(managerCanReadFile("manager", "sante")).toBe(false);
    expect(managerCanReadFile("director", "sante")).toBe(true);
    // Audit RH v0.611.5 : bulletins, identité, contrats et DPAE aussi réservés à team.sensitive.
    expect(managerCanReadFile("manager", "bulletin")).toBe(false);
    expect(managerCanReadFile("manager", "identite")).toBe(false);
    expect(managerCanReadFile("manager", "attestation")).toBe(true);
    expect(managerCanReadFile("accountant", "bulletin")).toBe(true);
    // C02-125 : un compte rendu d'entretien et un avertissement signé (rangé dans « autre ») ne sont pas lus par le chef.
    for (const c of ["entretien", "autre"]) {
      expect(FILE_SENSITIVITY[c]).toBe("confidentiel");
      expect(managerCanReadFile("chef", c)).toBe(false);
      expect(managerCanReadFile("viewer", c)).toBe(false);
      expect(managerCanReadFile("controller", c)).toBe(false);
      expect(managerCanReadFile("manager", c)).toBe(true);
      expect(managerCanReadFile("rh", c)).toBe(true);
    }
    expect(managerCanReadFile("accountant", "entretien")).toBe(false);
    expect(managerCanReadFile("chef", "attestation")).toBe(true);
  });
});

describe("documents : date de préavis saisie (v0.87)", () => {
  it("état : aucun, lointain, proche (bornes incluses), passé", () => {
    expect(noticeState(null, 30, "2026-11-28")).toEqual({ state: "none", days: null });
    expect(noticeState("2026-12-29", 30, "2026-11-28")).toEqual({ state: "ok", days: 31 });
    expect(noticeState("2026-12-28", 30, "2026-11-28")).toEqual({ state: "soon", days: 30 });
    expect(noticeState("2026-11-28", 30, "2026-11-28")).toEqual({ state: "soon", days: 0 });
    expect(noticeState("2026-11-27", 30, "2026-11-28")).toEqual({ state: "passed", days: -1 });
  });
  it("libellés : date saisie, jamais un délai calculé", () => {
    expect(noticeLabel("soon", 10)).toBe("Préavis à envoyer d'ici 10 jours (date saisie)");
    expect(noticeLabel("soon", 1)).toBe("Préavis à envoyer d'ici 1 jour (date saisie)");
    expect(noticeLabel("passed", -4)).toBe("Date de préavis passée depuis 4 jours");
    expect(noticeLabel("none", null)).toBe("Sans date de préavis");
    // Ne doit pas ressembler au libellé d'échéance (textes contrôlés par l'e2e).
    expect(noticeLabel("soon", 10)).not.toMatch(/Échéance dans/);
  });
});
