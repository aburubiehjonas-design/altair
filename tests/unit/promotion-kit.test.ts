import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  CALLOUTS,
  CAMPAIGNS,
  DAILY_BUDGETS_CENTS,
  KEYWORDS,
  NEGATIVE_KEYWORDS,
  NETWORKS,
  POSTS,
  SITE,
  SITELINKS,
  adsEditorCsv,
  monthlyCapCents,
  perCampaignCents,
  STORE_KEYWORDS,
} from "@/lib/platform/promotion-kit";
import { normalizeSocialUrl } from "@/lib/services/platform/promotion";
import { ALL_SITE_PATHS } from "@/lib/site/nav";

const len = (s: string) => [...s].length;
const KIT = readFileSync("src/lib/platform/promotion-kit.ts", "utf8");

describe("Faire connaître ALTAIR : kit de communication", () => {
  it("respecte les décisions du porteur : membres, aucune promesse « à vie »", () => {
    // Aucun nom de concurrent : vérifié pour tout le dépôt par tests/unit/depot-public.test.ts.
    // Offre payante masquée le 28/12 : « sans paiement » (carte du porteur du 21/12), jamais une promesse pour toujours.
    expect(KIT).not.toMatch(/gratuit|sans engagement|jamais payant|à vie\b/i);
    // Les restaurants sont des « membres » d'ALTAIR (porteur, 21/12) : jamais « client » dans les textes publiés.
    const published = [
      ...NETWORKS.map((n) => n.bio),
      ...POSTS.flatMap((p) => [p.hook, p.caption]),
      ...CAMPAIGNS.flatMap((c) => c.adGroups.flatMap((g) => [...g.headlines, ...g.descriptions])),
      ...CALLOUTS,
    ].join("\n");
    expect(published).not.toMatch(/\bclients?\b/i);
    expect(published).toMatch(/sans paiement/);
  });

  it("chaque biographie tient dans la limite de son réseau", () => {
    for (const n of NETWORKS) expect(len(n.bio), n.key).toBeLessThanOrEqual(n.bioMax);
  });

  it("annonces Google Ads dans les limites de Google (titres 30, descriptions 90, 3 à 15 titres, 2 à 4 descriptions)", () => {
    for (const c of CAMPAIGNS)
      for (const g of c.adGroups) {
        expect(g.headlines.length, g.name).toBeGreaterThanOrEqual(3);
        expect(g.headlines.length, g.name).toBeLessThanOrEqual(15);
        expect(g.descriptions.length, g.name).toBeGreaterThanOrEqual(2);
        expect(g.descriptions.length, g.name).toBeLessThanOrEqual(4);
        expect(new Set(g.headlines).size).toBe(g.headlines.length);
        for (const h of g.headlines) expect(len(h), h).toBeLessThanOrEqual(30);
        for (const d of g.descriptions) expect(len(d), d).toBeLessThanOrEqual(90);
        for (const k of g.keywords) expect(len(k.text), k.text).toBeLessThanOrEqual(80);
        expect(g.finalUrl.startsWith(SITE)).toBe(true);
        expect(ALL_SITE_PATHS).toContain(g.finalUrl.slice(SITE.length));
      }
    for (const l of SITELINKS) {
      expect(len(l.text), l.text).toBeLessThanOrEqual(25);
      expect(ALL_SITE_PATHS).toContain(l.url.slice(SITE.length));
    }
    for (const c of CALLOUTS) expect(len(c), c).toBeLessThanOrEqual(25);
    expect(NEGATIVE_KEYWORDS.some((n) => /engineering/.test(n))).toBe(true);
  });

  it("chaque recherche visée et chaque publication renvoie vers une page du site qui existe", () => {
    for (const k of KEYWORDS) expect(ALL_SITE_PATHS, k.query).toContain(k.page);
    for (const p of POSTS) expect(ALL_SITE_PATHS, p.hook).toContain(p.link.slice(SITE.length));
    expect(new Set(KEYWORDS.map((k) => k.query)).size).toBe(KEYWORDS.length);
  });

  it("les mots-clés des applications sont ceux des fiches des stores, 100 caractères au plus", () => {
    for (const k of STORE_KEYWORDS) {
      expect(len(k.keywords), k.app).toBeLessThanOrEqual(100);
      expect(readFileSync(`mobile/store/${k.file}.md`, "utf8")).toContain(
        `| Mots-clés Apple (100 max.) | ${k.keywords} |`,
      );
    }
  });

  it("le budget total est partagé entre les campagnes, sans jamais dépasser le total choisi", () => {
    for (const b of DAILY_BUDGETS_CENTS) expect(perCampaignCents(b) * CAMPAIGNS.length).toBeLessThanOrEqual(b);
    expect(perCampaignCents(1000)).toBe(250);
  });

  it("plafond mensuel de Google : 30,4 fois le budget quotidien, en centimes entiers", () => {
    expect(monthlyCapCents(500)).toBe(15200);
    expect(monthlyCapCents(1000)).toBe(30400);
    for (const b of DAILY_BUDGETS_CENTS) expect(Number.isInteger(monthlyCapCents(b))).toBe(true);
  });

  it("le fichier pour Google Ads Editor contient chaque campagne, mot-clé et annonce", () => {
    const csv = adsEditorCsv(4000);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toMatch(/^Campaign,Campaign Type,Budget,/);
    expect(lines[0]).toContain("Headline 15");
    for (const c of CAMPAIGNS) {
      expect(lines.filter((l) => l.startsWith(`${c.name},Search,10.00,`))).toHaveLength(1);
      for (const g of c.adGroups) for (const k of g.keywords) expect(csv).toContain(`,${k.text},${k.match},`);
    }
    const ads = lines.filter((l) => l.includes("Responsive search ad"));
    expect(ads).toHaveLength(CAMPAIGNS.reduce((n, c) => n + c.adGroups.length, 0));
    expect(csv).toContain('"altair engineering"'.replace(/"/g, ""));
    expect(adsEditorCsv(1000)).toContain(",2.50,");
  });
});

describe("Faire connaître ALTAIR : adresses des réseaux", () => {
  it("accepte l'adresse du profil, avec ou sans https, et retire le suivi", () => {
    expect(normalizeSocialUrl("instagram", "instagram.com/altair.paris")).toBe("https://instagram.com/altair.paris");
    expect(normalizeSocialUrl("tiktok", "https://www.tiktok.com/@altair.paris?lang=fr")).toBe(
      "https://www.tiktok.com/@altair.paris",
    );
    expect(normalizeSocialUrl("facebook", "http://facebook.com/altair.paris/")).toBe(
      "https://facebook.com/altair.paris",
    );
    expect(normalizeSocialUrl("linkedin", "  ")).toBeNull();
  });
  it("garde le numéro d'une page Facebook sans nom, sans le suivi (C14-064)", () => {
    const page = "https://www.facebook.com/profile.php?id=61550000000000";
    expect(normalizeSocialUrl("facebook", page)).toBe(page);
    expect(normalizeSocialUrl("facebook", `${page}&locale=fr_FR#fil`)).toBe(page);
    expect(normalizeSocialUrl("facebook", "https://www.facebook.com/profile.php?sk=about&id=61550000000000")).toBe(
      page,
    );
    expect(normalizeSocialUrl("facebook", "https://www.facebook.com/people/Altair/61550000000000/?ref=x")).toBe(
      "https://www.facebook.com/people/Altair/61550000000000",
    );
    expect(() => normalizeSocialUrl("facebook", "https://www.facebook.com/profile.php")).toThrow(/Facebook/);
    expect(normalizeSocialUrl("instagram", "https://www.instagram.com/altair.paris/?igsh=abc#x")).toBe(
      "https://www.instagram.com/altair.paris",
    );
  });
  it("refuse une adresse d'un autre site ou d'un autre réseau", () => {
    expect(() => normalizeSocialUrl("instagram", "https://evil.example/altair")).toThrow(/Instagram/);
    expect(() => normalizeSocialUrl("tiktok", "https://instagram.com/altair")).toThrow(/TikTok/);
    expect(() => normalizeSocialUrl("youtube", "javascript:alert(1)")).toThrow();
  });
});
