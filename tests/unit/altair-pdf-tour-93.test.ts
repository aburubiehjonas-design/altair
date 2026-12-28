/** Tour 93 : balises autour d'un texte corrigé. */
import { describe, expect, it } from "vitest";
import { marksAround } from "@/lib/pdf-engine/page-objects";

describe("passages balisés autour d'un texte retiré", () => {
  it("donne leurs numéros et leur retire le texte de remplacement, sans toucher aux autres", () => {
    const page =
      "/P <</MCID 3>> BDC /Span <</ActualText (a b)>> BDC (un) Tj EMC EMC /P /MC0 BDC (deux) Tj EMC /P <</MCID 9 /Alt (c)>> BDC (trois) Tj EMC";
    const at = (t: string) => ({ start: page.indexOf(`(${t})`) });
    const r = marksAround(Buffer.from(page), [at("un"), at("deux")]);
    expect([...r.ids]).toEqual([3]);
    expect([...r.names]).toEqual(["MC0"]);
    expect(r.tags.map((t) => t.text.trim())).toEqual(["/Span BMC"]);
    expect(marksAround(Buffer.from(page), [at("trois")]).tags[0]!.text.trim()).toBe("/P <</MCID 9>> BDC");
  });
});
