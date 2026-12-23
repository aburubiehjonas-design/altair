import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { asBoolean, asForm, asNumber, asOptionalText, asText, asTexts } from "@/lib/web/action-args";

/**
 * K-864 (v0.872) : une action serveur appelée à la main avec d'autres arguments que ceux du formulaire levait une
 * `TypeError` (erreur 500). Robot du 23/12 : 158 des 656 actions du site. Chaque action ramène ses arguments au type attendu.
 */
describe("Actions serveur : arguments d'un autre type", () => {
  it("les gardes ramènent chaque valeur au type attendu", () => {
    const f = new FormData();
    expect(asForm(f)).toBe(f);
    expect(asForm("x")).toBeInstanceOf(FormData);
    expect([...asForm({ get: 1 }).keys()]).toEqual([]);
    expect(asText("a")).toBe("a");
    expect(asText({})).toBe("");
    expect(asOptionalText(3)).toBeUndefined();
    expect(asTexts(["a", 1, null, "b"])).toEqual(["a", "b"]);
    expect(asTexts("a")).toEqual([]);
    expect(asNumber(2)).toBe(2);
    expect(asNumber("2")).toBeNaN();
    expect(asBoolean("true")).toBe(false);
    expect(asBoolean(true)).toBe(true);
  });

  it("toutes les actions des fichiers « use server » gardent leurs arguments (scripts/gardes-actions.mjs)", () => {
    const out = execFileSync("node", ["scripts/gardes-actions.mjs", "--check"], { encoding: "utf8" });
    expect(out).toContain("Toutes les actions serveur gardent leurs arguments.");
  });
});
