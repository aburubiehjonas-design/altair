import { describe, expect, it } from "vitest";
import {
  HEALTH_HELP,
  HEALTH_LABEL,
  MAX_AUTO_FAILURES,
  connectionHealth,
  countsText,
  intervalText,
  isValidInterval,
  nextSyncAfter,
  syncOutcome,
  type ConnectionState,
} from "@/lib/integrations/health";
import { CONNECTORS, connectorAvailability } from "@/lib/integrations/registry";

const now = new Date("2026-11-30T12:00:00Z");
const h = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const base: ConnectionState = {
  status: "connected",
  hasSecret: true,
  lastSyncAt: h(1),
  autoSync: true,
  syncIntervalHours: 24,
  consecutiveFailures: 0,
};

describe("santé d'une connexion", () => {
  it("jamais « en bonne santé » sans accès ni lecture réussie", () => {
    expect(connectionHealth(null, now)).toBe("not_configured");
    expect(connectionHealth({ ...base, status: "not_configured", hasSecret: false }, now)).toBe("not_configured");
    expect(connectionHealth({ ...base, status: "disabled", hasSecret: false }, now)).toBe("disabled");
    expect(connectionHealth({ ...base, lastSyncAt: null }, now)).toBe("never_synced");
    expect(connectionHealth({ ...base, status: "pending_verification", lastSyncAt: null }, now)).toBe("never_synced");
  });

  it("récente = bonne santé ; ancienne = données anciennes (2 intervalles en automatique, 7 jours en manuel)", () => {
    expect(connectionHealth(base, now)).toBe("healthy");
    expect(connectionHealth({ ...base, lastSyncAt: h(47) }, now)).toBe("healthy");
    expect(connectionHealth({ ...base, lastSyncAt: h(49) }, now)).toBe("stale");
    expect(connectionHealth({ ...base, autoSync: false, lastSyncAt: h(6 * 24) }, now)).toBe("healthy");
    expect(connectionHealth({ ...base, autoSync: false, lastSyncAt: h(8 * 24) }, now)).toBe("stale");
  });

  it("erreur : nouvel essai prévu, puis un essai par jour après trop d'échecs", () => {
    expect(connectionHealth({ ...base, status: "error", consecutiveFailures: 1 }, now)).toBe("failing");
    expect(connectionHealth({ ...base, status: "error", consecutiveFailures: 0 }, now)).toBe("failing");
    expect(connectionHealth({ ...base, status: "error", consecutiveFailures: MAX_AUTO_FAILURES }, now)).toBe(
      "suspended",
    );
  });

  it("chaque état a un libellé et une explication", () => {
    for (const k of Object.keys(HEALTH_LABEL) as (keyof typeof HEALTH_LABEL)[])
      expect(HEALTH_HELP[k].length).toBeGreaterThan(20);
  });
});

describe("calendrier de synchronisation automatique", () => {
  const min = (d: Date | null) => (d ? (d.getTime() - now.getTime()) / 60_000 : null);
  it("succès : intervalle normal ; sans automatique : aucune", () => {
    expect(min(nextSyncAfter(now, true, 24, 0))).toBe(24 * 60);
    expect(nextSyncAfter(now, false, 24, 0)).toBeNull();
    expect(nextSyncAfter(now, false, 24, 3)).toBeNull();
  });
  it("échec : 15 min, 30 min, 1 h, 2 h… plafonné à l'intervalle, puis une fois par jour", () => {
    expect([1, 2, 3, 4, 5].map((f) => min(nextSyncAfter(now, true, 24, f)))).toEqual([15, 30, 60, 120, 240]);
    expect(min(nextSyncAfter(now, true, 1, 4))).toBe(60);
    expect(min(nextSyncAfter(now, true, 6, MAX_AUTO_FAILURES))).toBe(24 * 60);
    expect(min(nextSyncAfter(now, true, 168, 40))).toBe(168 * 60);
    expect(nextSyncAfter(now, false, 24, 40)).toBeNull();
  });
  it("résultat global et intervalle autorisé", () => {
    expect(syncOutcome([{ error: null }, { error: null }])).toBe("success");
    expect(syncOutcome([{ error: null }, { error: "Droit manquant" }])).toBe("partial");
    expect(syncOutcome([{ error: "x" }])).toBe("error");
    expect(syncOutcome([])).toBe("error");
    expect([0, 1, 24, 168, 169, 1.5].map(isValidInterval)).toEqual([false, true, true, true, false, false]);
  });
});

describe("catalogue du cahier des charges (§2)", () => {
  it("contient les logiciels demandés, sans en déclarer aucun vérifié hors Gmail et compte Google", () => {
    const wanted = [
      "cashpad",
      "lightspeed",
      "zelty",
      "laddition",
      "tiller",
      "square",
      "sumup",
      "innovorder",
      "pennylane",
      "bank_aggregator",
      "payroll_software",
      "einvoicing",
      "stripe",
      "accountant",
      "google_business",
      "tripadvisor",
      "meta",
      "whatsapp",
      "tiktok",
      "youtube",
      "xiaohongshu",
      "gmail",
      "outlook",
      "uber_eats",
      "deliveroo",
      "just_eat",
      "thefork",
      "opentable",
      "zenchef",
      "website",
    ];
    const have = new Set(CONNECTORS.map((c) => c.provider));
    for (const p of wanted) expect(have.has(p), p).toBe(true);
    // Compte Google : relié en vrai depuis le 10/12/2026, jeton renouvelé sans nouvelle connexion le 20/12/2026 (K-223).
    expect(CONNECTORS.filter((c) => connectorAvailability(c) === "verified").map((c) => c.provider)).toEqual([
      "gmail",
      "google_account",
    ]);
    // Cashpad (v0.635.2) : documenté par des sources tierces, codé, jamais appelé réellement.
    expect(CONNECTORS.find((c) => c.provider === "cashpad")!.verification).toBe("documented_unverified");
  });
});

describe("page d'un connecteur : textes en français (C12-147)", () => {
  it("l'historique nomme ce qui a été lu, sans mot anglais", () => {
    expect(countsText({ supplier_invoice: 3, transaction: 0 })).toBe(
      "Factures fournisseurs : 3 · Transactions bancaires : 0",
    );
    expect(countsText({ closures: 2, imported: 1, tickets: 40 })).toBe(
      "Clôtures lues : 2 · Clôtures importées : 1 · Tickets : 40",
    );
    expect(countsText({})).toBe("");
  });
  it.each([
    [1, "toutes les heures"],
    [6, "toutes les 6 h"],
    [24, "tous les jours"],
    [48, "tous les 2 jours"],
    [168, "toutes les semaines"],
  ])("%i h : %s", (heures, texte) => {
    expect(intervalText(heures)).toBe(texte);
  });
});
