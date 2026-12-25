/**
 * Listes fermées de la base (v0.461, ADR-288) : chaque liste de `src/lib/db/value-lists.ts` (types de colonnes + contraintes
 * CHECK de la migration 0238) doit contenir exactement les codes que l'application propose à l'écran. Un code ajouté d'un
 * côté sans l'autre ferait refuser une saisie par la base, ou laisserait passer une valeur inconnue.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as L from "@/lib/db/value-lists";
import { RESERVATION_SOURCES } from "@/lib/reservations/rules";
import { CONTRACT_KINDS } from "@/lib/team/hr";
import { CANDIDATE_SOURCES } from "@/lib/team/development";
import { ABSENCE_KINDS } from "@/lib/team/planning";
import { EVENT_KINDS } from "@/lib/quotes/rules";
import { LEAD_SOURCES, ACTIVITY_KINDS } from "@/lib/commercial/rules";
import { ESTABLISHMENT_KINDS } from "@/lib/compliance/rules";
import { EQUIPMENT_KINDS } from "@/lib/haccp/rules";
import { CONSENT_SOURCES } from "@/lib/services/reservations/customers";
import { PHOTO_MODES } from "@/lib/services/team/clock-preuves";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";

const codes = (xs: readonly { code: string }[]) => xs.map((x) => x.code).sort();
const sorted = (xs: readonly string[]) => [...xs].sort();

describe("listes fermées de la base = listes de l'application", () => {
  it.each([
    ["sources de réservation", L.RESERVATION_SOURCE_CODES, codes(RESERVATION_SOURCES)],
    ["types de contrat", L.CONTRACT_KIND_CODES, codes(CONTRACT_KINDS)],
    ["sources de candidature", L.CANDIDATE_SOURCE_CODES, codes(CANDIDATE_SOURCES)],
    ["types d'absence", L.ABSENCE_KIND_CODES, codes(ABSENCE_KINDS)],
    ["types d'événement (devis)", L.EVENT_KIND_CODES, codes(EVENT_KINDS)],
    ["sources de prospect", L.LEAD_SOURCE_CODES, codes(LEAD_SOURCES)],
    ["types d'activité commerciale", L.LEAD_ACTIVITY_KIND_CODES, codes(ACTIVITY_KINDS)],
    ["types d'établissement", L.ESTABLISHMENT_KIND_CODES, sorted(ESTABLISHMENT_KINDS)],
    ["types d'équipement HACCP", L.EQUIPMENT_KIND_CODES, codes(EQUIPMENT_KINDS)],
    ["photo à la pointeuse", L.CLOCK_PHOTO_MODE_CODES, sorted(PHOTO_MODES)],
    ["unités d'achat", L.PURCHASE_UNIT_CODES, sorted(PURCHASE_UNITS)],
  ])("%s", (_name, db, app) => {
    expect(sorted(db)).toEqual(app);
  });

  it("aucune liste connue n'est recopiée à la main dans le schéma : la copie vieillit seule (C12-020)", () => {
    const known = Object.entries(L).flatMap(([name, v]): [string, readonly string[]][] =>
      Array.isArray(v) ? [[name, v]] : [],
    );
    const copies: string[] = [];
    for (const f of readdirSync("src/lib/db/schema"))
      for (const m of readFileSync(`src/lib/db/schema/${f}`, "utf8").matchAll(/IN \(('[^)]*')\)/g)) {
        const list = [...m[1]!.matchAll(/'([^']*)'/g)].map((x) => x[1]!);
        for (const [name, codes] of known) {
          const same = list.filter((c) => codes.includes(c)).length;
          if (same >= 5 && same / Math.max(list.length, codes.length) > 0.8) copies.push(`${f} : ${name}`);
        }
      }
    expect(copies).toEqual([]);
  });

  it("consentement : les choix de l'écran plus les origines automatiques", () => {
    for (const c of codes(CONSENT_SOURCES)) expect(L.CONSENT_SOURCE_CODES).toContain(c);
    for (const auto of ["desabonnement", "reservation_en_ligne", "effacement", "retrait"])
      expect(L.CONSENT_SOURCE_CODES).toContain(auto);
  });

  it("unités de rendement ⊂ unités d'achat", () => {
    for (const u of L.YIELD_UNIT_CODES) expect(L.PURCHASE_UNIT_CODES).toContain(u);
  });

  it("heure HH:MM", () => {
    const re = new RegExp(L.TIME_HHMM_PATTERN);
    expect(["00:00", "09:05", "23:59"].every((t) => re.test(t))).toBe(true);
    expect(["9:05", "24:00", "12:60", "12:00:00", ""].some((t) => re.test(t))).toBe(false);
  });

  it("sqlInList échappe les apostrophes", () => {
    expect(L.sqlInList(["a", "l'b"])).toBe("'a', 'l''b'");
  });
});
