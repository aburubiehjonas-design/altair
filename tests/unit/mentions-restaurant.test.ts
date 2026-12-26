import { describe, expect, it } from "vitest";
import { changerMentionsRestaurant, mentionsRestaurant } from "@/lib/team/mentions-restaurant";

/** Audit 360° C07-110 : l'URSSAF, la santé au travail, le secteur et les caméras sont ceux du restaurant. */
const paris = { id: "p", postalCode: "75011" };
const lyon = { id: "l", postalCode: "69002" };

describe("mentions propres au restaurant", () => {
  it("l'URSSAF remplie avec le premier restaurant ne vaut pas dans une autre région", () => {
    const h = { urssaf: "URSSAF Île-de-France" };
    expect(mentionsRestaurant(h, paris).urssaf).toBe("URSSAF Île-de-France");
    expect(mentionsRestaurant(h, lyon).urssaf).toBe("URSSAF Rhône-Alpes");
    expect(mentionsRestaurant({ urssaf: "Caisse choisie à la main" }, lyon).urssaf).toBe("Caisse choisie à la main");
    expect(mentionsRestaurant(h, { id: "x", postalCode: null }).urssaf).toBe("URSSAF Île-de-France");
    expect(mentionsRestaurant(null, { id: "x", postalCode: null }).urssaf).toBeNull();
  });
  it("la valeur du restaurant passe avant celle de la société ; vidée, elle reste vide", () => {
    const h = {
      occupationalHealth: "Santé Paris",
      videoSurveillance: "non",
      restaurants: { l: { occupationalHealth: "Santé Lyon", videoSurveillance: "" } },
    };
    expect(mentionsRestaurant(h, lyon)).toMatchObject({ occupationalHealth: "Santé Lyon", videoSurveillance: null });
    expect(mentionsRestaurant(h, paris)).toMatchObject({ occupationalHealth: "Santé Paris", videoSurveillance: "non" });
  });
  it("seules les cases changées sont gardées pour le restaurant", () => {
    const h = { occupationalHealth: "Santé Paris", urssafNumber: "117" };
    const seen = mentionsRestaurant(h, lyon);
    expect(changerMentionsRestaurant(h, lyon, seen)).toEqual({});
    expect(changerMentionsRestaurant(h, lyon, { ...seen, occupationalHealth: null, urssafCode: "827" })).toEqual({
      occupationalHealth: "",
      urssafCode: "827",
    });
  });
});
