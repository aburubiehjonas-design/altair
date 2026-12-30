import { describe, expect, it } from "vitest";
import { alertSummary, presenceReport, weekFromPageHours, type PresenceInput } from "@/lib/seo/presence";
import { compareNap, weekFromServices } from "@/lib/seo/consistency";

const week = weekFromServices([
  { day: 2, opens: "12:00", closes: "14:30" },
  { day: 2, opens: "19:00", closes: "22:30" },
]);
const reference = {
  name: "Le Lion",
  address: "3 rue Oberkampf, 75011 Paris",
  phone: "+33 1 40 00 00 00",
  website: "https://lelion.fr",
  hours: week,
};
const base: PresenceInput = {
  reference,
  establishmentId: "e1",
  google: {
    linked: true,
    error: null,
    fields: compareNap(reference, { ...reference, phone: "+33 1 40 99 99 99", website: null }),
    description: "Trattoria.",
    categories: 1,
  },
  facebook: {
    linked: true,
    error: null,
    page: {
      about: "",
      phone: "01 40 00 00 00",
      website: "https://lelion.fr/",
      hours: { tue_1_open: "12:00", tue_1_close: "14:30", tue_2_open: "19:00", tue_2_close: "22:30" },
    },
  },
  sites: [
    { code: "tripadvisor", label: "Tripadvisor", check: "a_corriger", url: "https://tripadvisor.fr/x" },
    { code: "bing", label: "Bing", check: "ok", url: "https://bing.com/x" },
    { code: "apple", label: "Apple Plans", check: "a_verifier", url: "https://maps.apple.com/x" },
  ],
};

describe("présence en ligne (v0.697)", () => {
  const r = presenceReport(base);
  const g = r.platforms.find((p) => p.platform === "google")!;
  const fb = r.platforms.find((p) => p.platform === "facebook")!;

  it("compare Google à la fiche ALTAIR et signale description courte et catégorie seule", () => {
    expect(g.issues.map((x) => [x.code, x.kind, x.weight])).toEqual([
      ["google.phone", "different", 3],
      ["google.website", "manquant", 2],
      ["google.description_courte", "manquant", 1],
      ["google.categories", "manquant", 1],
    ]);
    expect(g.issues[0]!.href).toBe("/reputation/fiche?e=e1");
    expect(g.total).toBe(13 + 3);
    expect(g.earned).toBe(16 - 7);
  });

  it("Facebook : même téléphone et horaires écrits autrement = exact ; « À propos » vide signalé", () => {
    expect(fb.issues.map((x) => x.code)).toEqual(["facebook.about"]);
    expect(weekFromPageHours({ tue_1_open: "12:00", tue_1_close: "14:30" }).TUESDAY).toEqual([
      { open: "12:00", close: "14:30" },
    ]);
  });

  it("accorde les alertes : adresse différente, horaires différents", () => {
    const field = (f: "address" | "hours", state: "different" | "absent_site") => ({
      ...base.google.fields![0]!,
      field: f,
      state,
    });
    const labels = presenceReport({
      ...base,
      google: { ...base.google, fields: [field("address", "different"), field("hours", "different")] },
    }).issues.map((x) => x.label);
    expect(labels).toContain("Adresse différente sur Google");
    expect(labels).toContain("Horaires différents sur Google");
    const missing = presenceReport({ ...base, google: { ...base.google, fields: [field("hours", "absent_site")] } });
    expect(missing.issues.find((x) => x.code === "google.hours")).toMatchObject({
      label: "Horaires absents de Google",
      advice: expect.stringMatching(/^Ajoutez-les/),
    });
  });

  it("autres sites : état vérifié par l'équipe, lien externe", () => {
    const s = r.platforms.find((p) => p.platform === "sites")!;
    expect(s.issues.map((x) => [x.code, x.weight, x.external])).toEqual([
      ["site.tripadvisor", 2, true],
      ["site.apple", 1, true],
    ]);
    expect([s.earned, s.total]).toEqual([3, 6]);
  });

  it("classe toutes les alertes, les plus importantes d'abord, et résume pour le lundi", () => {
    expect(r.issues[0]!.code).toBe("google.phone");
    expect(r.issues.map((x) => x.weight)).toEqual([...r.issues.map((x) => x.weight)].sort((a, b) => b - a));
    expect(alertSummary(r.issues)).toEqual({
      title: "4 informations à corriger en ligne",
      body: "Téléphone différent sur Google · « À propos » vide sur Facebook · Site internet absent de Google · et 1 autre",
    });
    expect(alertSummary(r.issues.filter((x) => x.weight === 1))).toBeNull();
  });

  it("rien de relié ni vérifié : aucune note inventée", () => {
    const none = presenceReport({
      ...base,
      google: { linked: false, error: null, fields: null, description: null, categories: 0 },
      facebook: { linked: false, error: null, page: null },
      sites: [],
    });
    expect(none.platforms.every((p) => p.total === 0 && !p.linked)).toBe(true);
    expect(none.issues).toEqual([]);
  });

  it("une erreur de lecture devient « à vérifier », pas une fausse différence", () => {
    const err = presenceReport({ ...base, facebook: { linked: true, error: "Jeton expiré", page: null } });
    expect(err.platforms.find((p) => p.platform === "facebook")!.issues).toMatchObject([
      { code: "facebook.lecture", kind: "a_verifier", advice: "Jeton expiré" },
    ]);
  });

  it("horaires différents : seulement les jours en cause", () => {
    const line = (mon: string) => [
      mon,
      "mar. fermé",
      "mer. fermé",
      "jeu. fermé",
      "ven. fermé",
      "sam. fermé",
      "dim. fermé",
    ];
    const r = presenceReport({
      ...base,
      google: {
        ...base.google,
        fields: [
          {
            field: "hours",
            state: "different",
            reference: line("lun. 12:00-14:30").join(" · "),
            site: line("lun. fermé").join(" · "),
            days: ["MONDAY"],
          },
        ],
      },
    });
    expect(r.issues.find((x) => x.code === "google.hours")!.advice).toBe(
      "Google affiche « lun. fermé » au lieu de « lun. 12:00-14:30 ».",
    );
  });
});
