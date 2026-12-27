import { describe, expect, it } from "vitest";
import { cleBrouillon, ecrireBrouillon, lireBrouillon, type XhsBrouillon } from "@/lib/xiaohongshu/brouillon";
import { DUREE_SAISIE_MS, rechercheUtile } from "@/lib/web/saisie-gardee";

const T = Date.parse("2026-12-24T10:00:00Z");
const b: XhsBrouillon = {
  kind: "soiree",
  dishId: "",
  ownZh: "",
  menuId: "",
  event: { code: "jazz", day: "2026-12-31", time: "20:00" },
  closure: { from: "2026-12-25", to: "2026-12-25" },
  title: "标题",
  body: "texte",
  tags: ["巴黎"],
  media: ["b", "a"],
  day: "2026-12-26",
  time: "19:00",
};

describe("publication Xiaohongshu commencée (appli MARKETING, tour 14)", () => {
  it("revient entière, photos dans l'ordre choisi, pendant 30 minutes", () => {
    const brut = ecrireBrouillon(b, T);
    expect(lireBrouillon(brut, T + DUREE_SAISIE_MS - 1, "2026-12-24")).toEqual(b);
    expect(lireBrouillon(brut, T + DUREE_SAISIE_MS, "2026-12-24")).toBeNull();
  });
  it("est oubliée si elle est illisible, incomplète ou datée d'un jour passé", () => {
    expect(lireBrouillon("{", T, "2026-12-24")).toBeNull();
    expect(lireBrouillon(JSON.stringify({ at: T, b: { ...b, media: [1] } }), T, "2026-12-24")).toBeNull();
    expect(lireBrouillon(JSON.stringify({ at: T, b: { ...b, event: null } }), T, "2026-12-24")).toBeNull();
    expect(lireBrouillon(ecrireBrouillon(b, T), T, "2026-12-27")).toBeNull();
  });
  it("garde la version de départ : un collègue a pu réécrire la publication entre-temps (tour 54)", () => {
    expect(lireBrouillon(ecrireBrouillon({ ...b, vue: "a1" }, T), T, "2026-12-24")?.vue).toBe("a1");
    expect(lireBrouillon(JSON.stringify({ at: T, b: { ...b, vue: 3 } }), T, "2026-12-24")).toBeNull();
  });
  it("ne passe jamais d'un établissement ou d'une publication à l'autre", () => {
    expect(new Set([cleBrouillon("x", null), cleBrouillon("y", null), cleBrouillon("x", "1")]).size).toBe(3);
  });
});

describe("retour après une reconnexion", () => {
  it("garde le format et l'établissement, rien d'autre", () => {
    expect(rechercheUtile("/instagram/programmer", "?type=carrousel&e=ab-1&ok=1")).toBe("?type=carrousel&e=ab-1");
    expect(rechercheUtile("/instagram/programmer", "?ok=1")).toBe("");
    expect(rechercheUtile("/facebook/programmer", "?e=ab-1&photo=cd-2")).toBe("?e=ab-1&photo=cd-2");
    expect(rechercheUtile("/instagram/programmer", "?type=//site")).toBe("");
    expect(rechercheUtile("/haccp/nettoyage", "?e=ab-1")).toBe("");
  });
});
