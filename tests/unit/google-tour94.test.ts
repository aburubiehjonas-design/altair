import { describe, expect, it } from "vitest";
import { checkAutoReply, reviewLanguage } from "@/lib/reputation/reply-safety";

/** Tour 94 (C21-250, C21-251) : 80 avis ordinaires inventés, et 270 avis très courts pour la langue. */
const held = (rating: number, text: string) => checkAutoReply({ rating, text }, "Merci").hold.length > 0;

describe("langue des avis très courts", () => {
  it.each([
    ["en", "Limp fries."],
    ["en", "Coldest soup in Paris"],
    ["es", "Patatas frías"],
    ["it", "Pesce secco"],
    ["de", "Suppe versalzen"],
    ["pt", "Espaço acolhedor"],
    ["pt", "Um pouco apertado"],
    ["nl", "Vlees taai"],
    ["pl", "Na pewno wrócimy"],
  ] as const)("%s : %s", (lang, t) => expect(reviewLanguage(t)).toBe(lang));
  it.each([
    "Ambiance cosy",
    "Sauce liquide",
    "Lunch rapide",
    "Restaurant normal",
    "Burger sec",
    "Staff au top",
    "Pizza top",
    "Tapas moyens",
    "Local trop petit",
    "Pasta al dente",
  ])("un avis français n'est jamais pris pour une autre langue : %s", (t) =>
    expect([null, "fr"]).toContain(reviewLanguage(t)),
  );
});

describe("un reproche ordinaire part sans relecture, un fait grave attend", () => {
  it.each([
    [3, "The bill came quickly, the food less so."],
    [3, "We waited ages for the bill"],
    [2, "The bill took forever"],
    [2, "Waiter disappeared for half an hour."],
    [2, "Entrecôte pleine de nerfs, purée tiède."],
    [2, "Table coincée entre la porte et le bar."],
    [2, "The steak was burnt"],
  ] as const)("part : %i ★ %s", (r, t) => expect(held(r, t)).toBe(false));
  it.each([
    [2, "The bill was wrong and they shrugged"],
    [2, "The bill included items we never had"],
    [1, "The waiter disappeared with my card"],
    [1, "My bag disappeared"],
    [1, "Le serveur m'a coincé la main dans la porte"],
    [2, "Hot soup spilled on my son and he got burned"],
  ] as const)("attend : %i ★ %s", (r, t) => expect(held(r, t)).toBe(true));
});
