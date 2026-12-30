import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { etatDuCompte } from "@/lib/web/compte-ferme";

const repond = (body: string, type = "application/json", status = 200) =>
  vi.stubGlobal("fetch", async () => new Response(body, { status, headers: { "Content-Type": type } }));
afterEach(() => vi.unstubAllGlobals());

describe("téléphone déconnecté à distance (tour 223)", () => {
  it("compte ouvert, fermé, ou remplacé par un autre", async () => {
    repond('{"owner":"p1:s1"}');
    expect(await etatDuCompte("p1:s1")).toBe("ouvert");
    expect(await etatDuCompte("p2:s1")).toBe("ferme");
    repond('{"owner":null}');
    expect(await etatDuCompte("p1:s1")).toBe("ferme");
  });
  it("panne, portail Wi-Fi ou réseau coupé : le planning affiché reste lisible", async () => {
    repond("{}");
    expect(await etatDuCompte("p1:s1")).toBe("inconnu");
    repond("<html>Connectez-vous au Wi-Fi</html>", "text/html");
    expect(await etatDuCompte("p1:s1")).toBe("inconnu");
    repond('{"owner":null}', "application/json", 503);
    expect(await etatDuCompte("p1:s1")).toBe("inconnu");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await etatDuCompte("p1:s1")).toBe("inconnu");
  });
  it("chaque page de Mon espace surveille son compte", () => {
    expect(readFileSync("src/app/mon-planning/layout.tsx", "utf8")).toContain("<ClosedAccount");
  });
});
