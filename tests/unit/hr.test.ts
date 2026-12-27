import { describe, expect, it } from "vitest";
import {
  chainToday,
  contractChains,
  contractToShow,
  endAfterAmendments,
  endedChains,
  isActiveOn,
  leavingChains,
  mask,
  normalizeIban,
  normalizeNir,
  versionToday,
} from "@/lib/team/hr";

describe("référentiels RH", () => {
  it("NIR : clé de contrôle, Corse, format", () => {
    expect(normalizeNir("1 85 05 78 006 084 91")).toBe("185057800608491");
    expect(normalizeNir("185057800608436")).toBeNull(); // mauvaise clé
    expect(normalizeNir("2 90 02 2A 004 011 19")).toBe("290022A00401119");
    expect(normalizeNir("12345")).toBeNull();
  });
  it("IBAN : contrôle modulo 97", () => {
    expect(normalizeIban("FR76 3000 6000 0112 3456 7890 189")).toBe("FR7630006000011234567890189");
    expect(normalizeIban("FR76 3000 6000 0112 3456 7890 188")).toBeNull();
  });
  it("masque et contrat en cours", () => {
    expect(mask("FR7630006000011234567890189")).toMatch(/^•+0189$/);
    expect(isActiveOn({ startDate: "2026-01-01", endDate: null }, "2026-11-28")).toBe(true);
    expect(isActiveOn({ startDate: "2026-01-01", endDate: "2026-06-30" }, "2026-11-28")).toBe(false);
    expect(isActiveOn({ startDate: "2026-12-01", endDate: null }, "2026-11-28")).toBe(false);
  });
  it("regroupe les avenants enchaînés sous leur contrat initial", () => {
    const c = (id: string, amendsId: string | null, startDate: string) => ({ id, amendsId, startDate });
    const chains = contractChains([
      c("a2", "a1", "2026-09-01"),
      c("x", null, "2027-01-01"),
      c("root", null, "2026-01-05"),
      c("a1", "root", "2026-04-01"),
    ]);
    expect(chains.map((ch) => [ch.root.id, ch.versions.map((v) => v.id)])).toEqual([
      ["x", ["x"]],
      ["root", ["root", "a1", "a2"]],
    ]);
  });
  it("document daté du jour : un contrat ou un avenant à venir ne remplace pas celui d'aujourd'hui", () => {
    const c = (id: string, amendsId: string | null, startDate: string, endDate: string | null = null) => ({
      id,
      amendsId,
      startDate,
      endDate,
    });
    const cddThenCdi = contractChains([c("cdd", null, "2026-09-01", "2026-12-31"), c("cdi", null, "2027-01-01")]);
    expect(chainToday(cddThenCdi, "2026-12-23")!.root.id).toBe("cdd");
    expect(chainToday(cddThenCdi, "2027-01-02")!.root.id).toBe("cdi");
    expect(chainToday(contractChains([c("futur", null, "2027-01-01")]), "2026-12-23")!.root.id).toBe("futur");
    expect(chainToday(contractChains([c("fini", null, "2026-01-01", "2026-06-30")]), "2026-12-23")!.root.id).toBe(
      "fini",
    );
    expect(chainToday([], "2026-12-23")).toBeUndefined();
    const versions = [c("v1", null, "2026-01-01"), c("v2", "v1", "2027-01-01")];
    expect(versionToday(versions, "2026-12-23").id).toBe("v1");
    expect(versionToday(versions, "2027-01-01").id).toBe("v2");
  });
  it("en-tête de fiche : dernier contrat d'un salarié sorti, avec le début de son embauche (CA02-90)", () => {
    const c = (id: string, amendsId: string | null, startDate: string, endDate: string | null) => ({
      id,
      amendsId,
      startDate,
      endDate,
    });
    const v1 = c("v1", null, "2025-03-01", "2026-03-31");
    const v2 = c("v2", "v1", "2026-04-01", "2026-06-30");
    const gone = contractChains([v1, v2]);
    expect(contractToShow(gone, null, "2026-12-23")).toEqual({ version: v2, since: "2025-03-01" });
    expect(contractToShow(gone, v2, "2026-05-01")).toEqual({ version: v2, since: "2025-03-01" });
    const next = c("futur", null, "2027-01-01", null);
    expect(contractToShow(contractChains([next]), null, "2026-12-23").since).toBe("2027-01-01");
    expect(contractToShow([], null, "2026-12-23")).toEqual({ version: null, since: null });
  });
  it("avenant à venir : la veille de son effet n'est pas la fin du contrat (C02-189)", () => {
    const c = (id: string, amendsId: string | null, endDate: string | null, endReason: string | null = null) => ({
      id,
      amendsId,
      endDate,
      endReason,
    });
    const v1 = c("v1", null, "2027-01-31", "avenant");
    const v2 = c("v2", "v1", null);
    expect(endAfterAmendments([v2, v1], v1)).toEqual({ endDate: null, endReason: null, next: v2 });
    // CDD : la fin reste celle de la dernière version, même après deux avenants.
    const w2 = c("v2", "v1", "2027-02-28", "avenant");
    const w3 = c("v3", "v2", "2027-04-30", "fin_cdd");
    expect(endAfterAmendments([w3, w2, v1], v1)).toEqual({ endDate: "2027-04-30", endReason: "fin_cdd", next: w2 });
    const seul = c("seul", null, "2026-12-31", "demission");
    expect(endAfterAmendments([seul], seul)).toEqual({ endDate: "2026-12-31", endReason: "demission", next: null });
  });
});

describe("papiers de départ (C12-208)", () => {
  const chain = (kind: string, startDate: string, endDate: string | null) => ({
    root: { kind, startDate },
    versions: [{ endDate }],
  });
  it("l'embauche du jour si sa fin est connue, puis les précédentes ; des extras, la dernière mission seulement", () => {
    const cdi = chain("cdi", "2026-12-01", null),
      extra2 = chain("extra", "2026-11-20", "2026-11-20"),
      extra1 = chain("extra", "2026-11-13", "2026-11-13"),
      cdd = chain("cdd", "2026-01-05", "2026-06-30");
    expect(leavingChains([cdi, extra2, extra1, cdd], "2026-12-27")).toEqual([extra2, cdd]);
    expect(leavingChains([extra2, extra1], "2026-12-27")).toEqual([extra2]);
    const ending = chain("cdd", "2026-12-01", "2027-02-28");
    expect(leavingChains([ending, cdd], "2026-12-27")).toEqual([ending, cdd]);
    expect(leavingChains([], "2026-12-27")).toEqual([]);
    expect(endedChains([ending, cdd], "2026-06-30")).toEqual([cdd]);
    expect(endedChains([ending, cdd], "2026-06-29")).toEqual([]);
  });
});
