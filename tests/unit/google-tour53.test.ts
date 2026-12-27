/** Audit 360°, chantier 21 Google, tour 53 : campagnes Google Ads, réglages et texte des actualités. */
import { describe, expect, it } from "vitest";
import { contactInPost } from "@/lib/google-posts/contact";
import { ADS_STEPS, CAMPAIGNS, adsEditorCsv } from "@/lib/platform/promotion-kit";
import { settingsSchema } from "@/lib/services/marketing/google-posts-reglages";

describe("fichier Google Ads", () => {
  it("chaque campagne arrive en pause : publier le fichier ne dépense rien", () => {
    const [head, ...rows] = adsEditorCsv(2000).trim().split("\r\n");
    const at = head!.split(",").indexOf("Campaign Status");
    expect(at).toBeGreaterThan(0);
    const campaigns = rows.map((r) => r.split(",")).filter((r) => r[1] === "Search");
    expect(campaigns).toHaveLength(CAMPAIGNS.length);
    for (const r of campaigns) expect(r[at], r[0]).toBe("Paused");
    expect(ADS_STEPS.some((s) => s.title === "Activer les campagnes")).toBe(true);
  });
});

describe("réglages des actualités", () => {
  const base = {
    scheduleMode: "per_week" as const,
    weekdays: [],
    perWeek: 2,
    postTime: "10:00",
    leadHours: 48,
    reviewMinRating: 5,
  };
  it("« Appeler » choisi avec le lien « Réserver » encore dans le champ : accepté, sans adresse", () => {
    const r = settingsSchema.safeParse({ ...base, defaultCtaType: "CALL", defaultCtaUrl: "https://a.fr/reserver" });
    expect(r.success && r.data.defaultCtaUrl).toBeNull();
    expect(r.success).toBe(true);
    expect(settingsSchema.safeParse({ ...base, defaultCtaType: "BOOK", defaultCtaUrl: "" }).success).toBe(false);
  });
});

describe("coordonnées dans une actualité", () => {
  it("repère un numéro, un e-mail ou un compte", () => {
    for (const t of ["Réservez au 01 23 45 67 89 !", "Tél. +33 (0)1.23.45.67.89", "0123456789"])
      expect(contactInPost(t), t).toBe("un numéro de téléphone");
    expect(contactInPost("Écrivez à contact@exemple.fr")).toBe("une adresse e-mail");
    expect(contactInPost("Suivez-nous @monresto")).toBe("un compte @");
    expect(contactInPost("@monresto pour nos photos")).toBe("un compte @");
  });
  it("laisse les prix, les dates et les horaires", () => {
    for (const t of [
      "Menu à 19,90 € du 01/02 au 03/04/2027",
      "De 12 h à 14 h 30, 10 % le 24.12.2026",
      "Rendez-vous @ 19 h",
      "Référence 90142687900",
    ])
      expect(contactInPost(t), t).toBeNull();
  });
});
