/** Tour 44 (chantier 04) : noms accordés dans les textes à marqueurs, horaires estimés jamais donnés pour vrais. */
import { describe, expect, it } from "vitest";
import { placerNom } from "@/lib/format/lieu";
import { adaptCampaignText } from "@/lib/marketing/campaign";
import { personalize } from "@/lib/marketing/rules";
import { explainReviewTrend } from "@/lib/reputation/trend";
import { buildReplyDraft } from "@/lib/reputation/rules";
import { draftDescription } from "@/lib/seo/rules";
import { presenceReport, type PresenceInput } from "@/lib/seo/presence";

describe("C04-247 : un nom de restaurant ou de ville s'accorde avec le mot qui le précède", () => {
  it("campagne de groupe : le texte proposé en exemple, pour plusieurs établissements", () => {
    const t = "Ce week-end chez {etablissement} à {ville} : huîtres !";
    expect(adaptCampaignText(t, { name: "Le Bistrot", city: "Le Mans" })).toBe(
      "Ce week-end au Bistrot au Mans : huîtres !",
    );
    expect(adaptCampaignText(t, { name: "Chez Paul", city: "Lyon" })).toBe("Ce week-end chez Paul à Lyon : huîtres !");
    expect(adaptCampaignText(t, { name: "La Table", city: "Les Ulis" })).toBe(
      "Ce week-end chez La Table aux Ulis : huîtres !",
    );
  });
  it("garde la majuscule, les autres mots et les noms sans article", () => {
    expect(placerNom("Chez {x}, on fête Noël", "{x}", "Les Halles")).toBe("Aux Halles, on fête Noël");
    expect(placerNom("L'équipe de {x}", "{x}", "Allard")).toBe("L'équipe d'Allard");
    expect(placerNom("Dîner au {x}", "{x}", "Bistrot du Port")).toBe("Dîner au Bistrot du Port");
    expect(placerNom("Venez voir {x} ($& $1)", "{x}", "Le $& Rouge")).toBe("Venez voir Le $& Rouge ($& $1)");
    expect(placerNom("Un relais {x}", "{x}", "Le Lion")).toBe("Un relais Le Lion");
  });
  it("newsletter et SMS", () => {
    expect(personalize("{prénom}, on vous attend chez {restaurant}", "Camille", "Le Bistrot")).toBe(
      "Camille, on vous attend au Bistrot",
    );
    expect(personalize("Soirée jazz. {restaurant}", null, "Le Bistrot")).toBe("Soirée jazz. Le Bistrot");
  });
  it("réponse aux avis avec un modèle", () => {
    const { text } = buildReplyDraft(
      { rating: 5, author: null, text: "Parfait" },
      {
        establishment: "Le Bistrot",
        signature: "L'équipe",
        action: "remercier",
        template: "Merci de votre visite chez {etablissement}.",
        tone: "chaleureux",
        language: "fr",
        forbiddenWords: [],
      },
    );
    expect(text).toContain("visite au Bistrot.");
  });
});

describe("C04-248 : horaires tirés des réservations", () => {
  const services = [{ weekdays: [2, 3], firstTime: "12:00", lastTime: "14:00" }];
  const week = {
    MONDAY: [],
    TUESDAY: [{ open: "12:00", close: "16:00" }],
    WEDNESDAY: [{ open: "12:00", close: "16:00" }],
    THURSDAY: [],
    FRIDAY: [],
    SATURDAY: [],
    SUNDAY: [],
  };
  const input = (hours: Record<string, string>): PresenceInput => ({
    reference: { name: "A", address: "B", phone: "0140000000", website: "https://a.fr", hours: week },
    bookingOnly: services,
    establishmentId: "e",
    google: { linked: false, error: null, fields: null, description: null, categories: 0 },
    facebook: {
      linked: true,
      error: null,
      page: { about: "Bonjour", phone: "0140000000", website: "https://a.fr", hours },
    },
    sites: [],
  });
  const open = { tue_1_open: "11:30", tue_1_close: "15:00", wed_1_open: "11:30", wed_1_close: "15:00" };
  it("de vrais horaires Facebook, compatibles, ne sont plus dits différents", () => {
    expect(presenceReport(input(open)).issues).toEqual([]);
    const { bookingOnly: _, ...sans } = input(open);
    expect(presenceReport(sans).issues.map((x) => x.code)).toEqual(["facebook.hours"]);
  });
  it("un jour fermé sur Facebook et ouvert à la réservation reste signalé, ce jour-là seulement", () => {
    const [i] = presenceReport(input({ tue_1_open: "11:30", tue_1_close: "15:00" })).issues;
    expect(i!.advice).toBe(
      "Facebook affiche « mer. fermé », mais vous prenez des réservations « mer. 12:00-16:00 » : corrigez l'un ou l'autre.",
    );
  });
  it("horaires absents : l'estimation n'est pas proposée à la publication", () => {
    const [i] = presenceReport(input({})).issues;
    expect(i!.advice).toContain("vrais horaires");
    expect(i!.advice).not.toContain("16:00");
  });
});

it("C04-249 : grands nombres d'avis avec l'espace des milliers", () => {
  const m = explainReviewTrend("2026-12-26", [], { googleTotal: 2815, inAltair: 1204, backfillDone: true }).message;
  expect(m.replace(/\s/g, " ")).toContain("1 204 avis sur 2 815");
});

describe("CA04-15 : description proposée quand la cuisine saisie est un type de lieu, un régime ou un masculin", () => {
  it.each([
    [["Crêperie"], "est une crêperie à Arles."],
    [["Brasserie"], "est une brasserie à Arles."],
    [["Bar à vin"], "est un bar à vin à Arles."],
    [["Fast food"], "est un fast food à Arles."],
    [["Brasserie", "Bar à vin"], "est une brasserie et un bar à vin à Arles."],
    [
      ["Pizzeria", "Italienne", "Pizza"],
      "est une pizzeria à Arles qui propose une cuisine italienne. À la carte : pizza.",
    ],
    [["Restaurant italien"], "est un restaurant italien à Arles."],
    [["Végétarien"], "est un restaurant à Arles qui propose des plats végétariens."],
    [["Végétarienne"], "est un restaurant à Arles qui propose une cuisine végétarienne."],
    [
      ["Italien", "Végétarien"],
      "est un restaurant à Arles qui propose une cuisine italienne et des plats végétariens.",
    ],
    [["Libanais"], "est un restaurant à Arles qui propose une cuisine libanaise."],
    [["Mexicain", "Grec"], "est un restaurant à Arles qui propose une cuisine mexicaine et grecque."],
    [["Charcuterie", "Anchois"], "est un restaurant à Arles. À la carte : charcuterie et anchois."],
    [["Bœuf", "Pain perdu"], "est un restaurant à Arles. À la carte : bœuf et pain perdu."],
  ])("%s", (cuisines, attendu) => {
    const t = draftDescription({ name: "Ida", city: "Arles", cuisines, priceRange: null, bookingUrl: null });
    expect(t.split(" Une adresse")[0]).toBe(`Ida ${attendu}`);
  });
});
