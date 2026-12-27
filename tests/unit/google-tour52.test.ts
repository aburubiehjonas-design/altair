/** Audit 360°, chantier 21 Google, tour 52 : modification de la fiche, cartes sur téléphone, adresses de site. */
import { describe, expect, it } from "vitest";
import { buildFichePatch, mapFicheEdit } from "@/lib/google/fiche-edit";
import { fetchFicheInfo } from "@/lib/google/insights";
import { completerAdresse } from "@/lib/web/adresse-web";
import { loyaltyClass } from "@/lib/wallet/google";
import { passJson } from "@/lib/wallet/apple";
import type { WalletCard } from "@/lib/wallet/card";

describe("fiche Google : refus clair avant l'envoi", () => {
  const cur = mapFicheEdit({ phoneNumbers: { primaryPhone: "3949" }, profile: { description: "Voir www.vieux.fr" } });
  it("un numéro incomplet est refusé ici, celui que Google garde déjà passe", () => {
    expect(() => buildFichePatch(cur, { phone: "01 23 45" })).toThrow(/Téléphone incomplet/);
    expect(buildFichePatch(cur, { phone: "3949", additionalPhones: ["01 23 45 67 89"] })?.updateMask).toEqual([
      "phoneNumbers",
    ]);
  });
  it("un lien dans la description est refusé ; inchangée, elle ne bloque rien", () => {
    expect(() => buildFichePatch(cur, { description: "Réservez sur www.monresto.fr" })).toThrow(/aucun lien/);
    expect(buildFichePatch(cur, { description: "Voir www.vieux.fr" })).toBeNull();
    expect(buildFichePatch(cur, { description: "Cuisine italienne. Terrasse l'été." })).not.toBeNull();
  });
});

describe("horaires lus sur Google", () => {
  const info = (periods: unknown[]) =>
    fetchFicheInfo(
      "t",
      "accounts/1/locations/2",
      async () => new Response(JSON.stringify({ regularHours: { periods } }), { status: 200 }),
      "2026-12-26",
    );
  it("une plage de toute la semaine n'ouvre pas que le lundi", async () => {
    const i = await info([{ openDay: "MONDAY", openTime: {}, closeDay: "SUNDAY", closeTime: { hours: 24 } }]);
    expect(i.hours).toBe("Tous les jours, 24 h sur 24");
  });
  it("midi et soir, minuit écrit « 24 h »", async () => {
    const i = await info([
      { openDay: "FRIDAY", openTime: { hours: 12 }, closeDay: "FRIDAY", closeTime: { hours: 14, minutes: 30 } },
      { openDay: "FRIDAY", openTime: { hours: 19 }, closeDay: "FRIDAY", closeTime: { hours: 24 } },
    ]);
    expect(i.hours).toBe("ven., 12 h – 14 h 30 et 19 h – 24 h");
  });
});

describe("adresse de site et cartes de fidélité", () => {
  it("« https:// » manquant ajouté, rien d'autre touché", () => {
    expect(completerAdresse("www.monresto.fr/carte?x=1")).toBe("https://www.monresto.fr/carte?x=1");
    for (const v of ["", "https://a.fr", "http://a.fr", "bonjour", "lea@exemple.fr", "javascript:alert(1)", "a b.fr"])
      expect(completerAdresse(v), v).toBe(v);
  });
  const card: WalletCard = {
    id: "1",
    code: "ABC",
    establishmentId: "2",
    establishment: "Restaurant Le Grand Exemple",
    firstName: null,
    rewardLabel: "Menu Grand Exemple",
    visitsPerReward: 10,
    progress: 1,
    available: 0,
    url: "https://altair.test/carte/ABC",
  };
  it("nom coupé entre deux mots, récompense écrite telle quelle", () => {
    const c = loyaltyClass(card, { issuerId: "1" }, "https://altair.test/l.png");
    expect(c.issuerName).toBe("Restaurant Le …");
    expect(c.programName.length).toBeLessThanOrEqual(40);
    expect(JSON.stringify(passJson(card, { passTypeId: "p", teamId: "t" }))).toContain(
      "Au bout de 10 : Menu Grand Exemple.",
    );
  });
});
