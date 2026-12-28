/** Audit Marketing lot 5 (v0.638) : campagnes de groupe (règles) et quota Google étalé (MKX-09, MKX-18). */
import { describe, expect, it } from "vitest";
import {
  CampaignError,
  adaptCampaignText,
  campaignBudget,
  campaignSiteState,
  checkCampaignText,
} from "@/lib/marketing/campaign";
import { BASE_SYNC_INTERVAL_MS, pickDueListings, syncIntervalMs } from "@/lib/reputation/sync-budget";

describe("campagnes de groupe", () => {
  it("n'accepte que {etablissement} et {ville}, et rien qui resterait tel quel", () => {
    expect(checkCampaignText("  Chez {etablissement} à {ville}  ", "T")).toBe("Chez {etablissement} à {ville}");
    expect(() => checkCampaignText("Bonjour {prenom}", "T")).toThrow(CampaignError);
    expect(() => checkCampaignText("Bonjour @[Prénom]", "T")).toThrow(/ne sera pas remplacé/);
    expect(() => checkCampaignText("Menu {etablissement", "T")).toThrow(/accolade/);
  });

  it("adapte le texte à chaque établissement, sans jamais inventer une ville", () => {
    expect(adaptCampaignText("{etablissement} ({ville})", { name: "Le Bistrot", city: "Lyon" })).toBe(
      "Le Bistrot (Lyon)",
    );
    expect(adaptCampaignText("Chez {etablissement}", { name: "La Brasserie", city: null })).toBe("Chez La Brasserie");
    expect(() => adaptCampaignText("À {ville}", { name: "La Brasserie", city: " " })).toThrow(/Ville inconnue/);
  });

  it("état d'un établissement : le plus urgent l'emporte", () => {
    expect(campaignSiteState("brouillon", null)).toBe("a_valider");
    expect(campaignSiteState("planifie", "a_valider")).toBe("a_valider");
    expect(campaignSiteState("publie", "planifie")).toBe("valide");
    expect(campaignSiteState("publie", "partiel")).toBe("partiel");
    expect(campaignSiteState("echec", "publie")).toBe("echec");
    expect(campaignSiteState("expire", null)).toBe("expire");
    expect(campaignSiteState("expire", "publie")).toBe("expire");
    // Parue puis retirée : ce n'est pas un refus ; encore en ligne ailleurs, elle reste « publiée » (C04-387).
    expect(campaignSiteState("retire", "annule")).toBe("retire");
    expect(campaignSiteState("retire", "publie")).toBe("publie");
    expect(campaignSiteState(null, null)).toBe("annule");
  });

  it("budget prévu consolidé exact, « non prévu » quand rien n'est saisi", () => {
    expect(campaignBudget(["120.10", null, "79.90"])?.toFixed()).toBe("200.00");
    expect(campaignBudget([null, null])).toBeNull();
  });
});

describe("quota Google étalé", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const ago = (s: number) => new Date(now.getTime() - s * 1000);
  it("une lecture par minute jusqu'à 200 fiches, puis moins souvent", () => {
    expect(syncIntervalMs(1)).toBe(BASE_SYNC_INTERVAL_MS);
    expect(syncIntervalMs(200)).toBe(BASE_SYNC_INTERVAL_MS);
    expect(syncIntervalMs(201)).toBe(115_000);
    expect(syncIntervalMs(1000)).toBe(295_000);
  });
  it("jamais plus de 200 lectures par minute, les moins récemment lues d'abord", () => {
    const many = Array.from({ length: 450 }, (_, i) => ({ key: `f${i}`, lastSyncAt: i < 10 ? null : ago(1000 - i) }));
    const due = pickDueListings(many, now);
    expect(due).toHaveLength(200);
    expect(due.slice(0, 10).every((d) => d.lastSyncAt === null)).toBe(true);
    expect(due[10]!.key).toBe("f10");
    // Lue il y a 30 s : pas encore due, même avec peu de fiches.
    expect(pickDueListings([{ key: "a", lastSyncAt: ago(30) }], now)).toHaveLength(0);
    expect(pickDueListings([{ key: "a", lastSyncAt: ago(60) }], now)).toHaveLength(1);
  });
});
