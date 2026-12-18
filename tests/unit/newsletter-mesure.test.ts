import { describe, expect, it } from "vitest";
import { campaignLinks, campaignText, rate, trackLinks } from "@/lib/marketing/rules";
import { brandedHtml } from "@/lib/mail/layout";

describe("newsletter : liens suivis et pixel (v0.570)", () => {
  const body =
    "Bonjour {prénom},\n\nRéservez : https://a.example/r.\nMenu (https://a.example/m) et https://a.example/m";
  it("liste les liens dans l'ordre, sans la ponctuation finale", () => {
    expect(campaignLinks(body)).toEqual(["https://a.example/r", "https://a.example/m", "https://a.example/m"]);
  });
  it("remplace chaque lien par son lien suivi, texte autour inchangé", () => {
    expect(trackLinks(body, (i) => `https://t/${i}`)).toBe(
      "Bonjour {prénom},\n\nRéservez : https://t/0.\nMenu (https://t/1) et https://t/2",
    );
  });
  it("pied de page : information et retrait seulement quand la mesure est active", () => {
    const off = campaignText(body, "Léa", { establishment: "Bistrot", unsubscribe: "U" });
    expect(off).toContain("https://a.example/r");
    expect(off).not.toMatch(/mesurons/);
    const on = campaignText(body, "Léa", { establishment: "Bistrot", unsubscribe: "U", trackLink: (i) => `T${i}` });
    expect(on).toMatch(/^Bonjour Léa,/);
    expect(on).not.toContain("https://a.example");
    expect(on).toMatch(/nous mesurons l'ouverture de cet e-mail et les clics.*: U$/);
  });
  it("pixel ajouté seulement en https", () => {
    expect(brandedHtml("x", { subject: "s", sender: "r", platform: false, pixel: "https://p/1" })).toContain(
      '<img src="https://p/1" width="1" height="1"',
    );
    expect(brandedHtml("x", { subject: "s", sender: "r", platform: false, pixel: "http://p/1" })).not.toContain(
      "http://p/1",
    );
    expect(brandedHtml("x", { subject: "s", sender: "r", platform: false })).not.toContain('width="1"');
  });
  it("taux : manquant quand personne n'est mesuré", () => {
    expect(rate(1, 3)).toBe(33);
    expect(rate(0, 0)).toBeNull();
  });
});
