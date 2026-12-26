import { strFromU8, strToU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { compteur, parMorceaux, remplacerMotif, zipParMorceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { dUneTraite } from "../aides/d-une-traite";

/** Audit 360°, chantier 13, tour 73 : grands fichiers traités par morceaux (C13-174, C13-175). */
describe("travail par morceaux", () => {
  it("remplace comme `replace`, avec et sans changement", () => {
    const cases: [string, RegExp][] = [
      ["<a><b/><c x='1'>é</c>", /<(\w+)/g],
      ["aaa", /b*/g],
      ["", /x/g],
      ["début x fin x", /x/g],
      ["1-2-3".repeat(20_000), /\d/g],
    ];
    for (const [text, re] of cases)
      for (const by of [(m: string) => m, (m: string) => `[${m}]`, () => ""])
        expect(dUneTraite(remplacerMotif(text, re, compteur(), (m) => by(m[0])))).toBe(text.replace(re, by));
  });

  it("l'archive se rouvre, contenus, ordre et noms compris", async () => {
    const files = {
      mimetype: strToU8("application/vnd.oasis.opendocument.text"),
      "été/feuille.xml": strToU8("<a/>".repeat(300_000)),
      vide: new Uint8Array(0),
      "photo.png": Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7919) % 251),
    };
    const zip = await parMorceaux(zipParMorceaux(files, ["mimetype"]));
    for (const back of [unzipSync(zip), openZip(zip)]) {
      expect(Object.keys(back)).toEqual(Object.keys(files));
      for (const [name, data] of Object.entries(files)) expect(Buffer.compare(back[name]!, data)).toBe(0);
    }
    expect(strFromU8(zip.subarray(30, 77), true)).toBe("mimetypeapplication/vnd.oasis.opendocument.text");
    expect(unzipSync(await parMorceaux(zipParMorceaux({})))).toEqual({});
  });
});
