import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { lireMessage, messageSigne } from "@/lib/web/message-signe";

const MOI = "11111111-1111-4111-8111-111111111111";
const UN_AUTRE = "22222222-2222-4222-8222-222222222222";

describe("réponse portée par l'adresse d'une page (C13-195)", () => {
  it("affiche la réponse écrite par ALTAIR, même après le passage dans l'adresse", () => {
    const texte = "Page « L'Été & Cie » reliée. 100 % ? Oui 👍";
    const url = new URL(`https://altair.paris/x?ok=${encodeURIComponent(messageSigne(MOI, texte))}`);
    expect(lireMessage(MOI, url.searchParams.get("ok")!)).toBe(texte);
  });
  it("n'affiche que ce qu'ALTAIR a écrit", () => {
    const vrai = messageSigne(MOI, "Compte relié.");
    for (const faux of [
      undefined,
      "",
      ".",
      "Une autre phrase.",
      `${"A".repeat(22)}.Une autre phrase`,
      `${"é".repeat(22)}.Une autre phrase`,
      vrai.replace("relié", "retiré"),
      `${vrai} Une suite.`,
      `${vrai.slice(0, 22)}.`,
      [vrai, vrai],
    ])
      expect(lireMessage(MOI, faux)).toBeNull();
  });
  it("une réponse préparée depuis un autre compte ne s'affiche pas", () => {
    expect(lireMessage(MOI, messageSigne(UN_AUTRE, "Une autre phrase."))).toBeNull();
  });
  it("coupe un texte trop long", () => {
    expect(lireMessage(MOI, messageSigne(MOI, "a".repeat(5000)))).toHaveLength(300);
  });
});

/** Un encadré est la voix d'ALTAIR : il ne reprend jamais un texte de l'adresse tel quel. */
const DANS_UN_ENCADRE = /<Alert\b[^>]*\btitle=\{[^}]*\b(?:sp|searchParams)\b(?:\.|\[)/;
const VARIABLE_DE_L_ADRESSE =
  /\bconst (\w+) = (?:typeof sp\.\w+ === "string" \? sp\.\w+(?:\.slice\([^)]*\))? : null|one\(sp\.\w+\))|\b(\w+) = one\(sp\.\w+\)/g;
const ecrans = ["src/app", "src/components"].flatMap((d) =>
  (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => path.join(d, f)),
);

it("aucun écran n'affiche en encadré un texte pris dans l'adresse", () => {
  expect(ecrans.length).toBeGreaterThan(500);
  const fautes = ecrans.filter((f) => {
    const s = readFileSync(f, "utf8");
    if (DANS_UN_ENCADRE.test(s)) return true;
    const lues = [...s.matchAll(VARIABLE_DE_L_ADRESSE)].map((m) => m[1] ?? m[2]!);
    return lues.some((v) => new RegExp(`<Alert\\b[^>]*\\btitle=\\{${v}\\}`).test(s));
  });
  expect(fautes).toEqual([]);
});
