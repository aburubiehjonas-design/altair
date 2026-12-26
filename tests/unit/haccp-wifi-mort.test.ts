import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sw = readFileSync("public/sw.js", "utf8");

describe("Wi-Fi connecté mais qui ne répond plus (appli HACCP, tour 94)", () => {
  it("après un premier échec, la page de secours arrive en 10 s et non 25 s de plus", () => {
    expect(sw).toContain("Date.now() < slowUntil ? 10000 : 25000");
    expect(sw).not.toMatch(/copy \? patience\(\) : 25000/);
  });
  it("la page « Pas de réseau » interroge le serveur : « online » n'arrive pas quand le Wi-Fi est resté connecté", () => {
    const secours = sw.slice(sw.indexOf("data-haccp-secours"));
    expect(secours).toMatch(/setInterval\(function\(\)\{if\(!document\.hidden\)fetch\("\/api\/health"/);
  });
});
