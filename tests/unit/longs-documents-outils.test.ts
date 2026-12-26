import { describe, expect, it } from "vitest";
import { lineDiff } from "@/lib/pdf-engine/diff";
import { refuseTooManyWords } from "@/lib/pdf-engine/helpers";
import { hasWords, missingAmounts, wordRetention } from "@/lib/pdf-engine/retention";
import { leftoverInAll, loneParts } from "@/lib/pdf-engine/redact";

/**
 * Tour 90 (C13-199 à C13-201) : un long document ne prive pas les autres personnes du serveur. On compte les fois où le serveur
 * a pu répondre à quelqu'un d'autre pendant le travail, jamais le temps : une machine lente ne change pas le résultat.
 */
async function turns<T>(work: () => Promise<T>): Promise<{ result: T; free: number }> {
  let free = 0;
  let going = true;
  const other = () => {
    free++;
    if (going) setImmediate(other);
  };
  setImmediate(other);
  const result = await work();
  going = false;
  return { result, free };
}

const long = (words: number, start = "mot") =>
  Array.from({ length: words }, (_, i) => `${start}${i} ${i % 900},${10 + (i % 90)}${i % 12 ? "" : "\n"}`).join(" ");
const page = (n: number, start: string) => Array.from({ length: n }, (_, i) => `${start} ${i}`).join("\n");

describe("longs documents : le serveur répond aux autres pendant le travail", () => {
  it("contrôle final : mots et montants comparés par petits paquets, sans changer le résultat", async () => {
    const text = long(60_000);
    const kept = await turns(() => wordRetention(text, text));
    expect(kept.result).toBe(1);
    expect(kept.free).toBeGreaterThan(20);
    const lost = await turns(() => missingAmounts(`${text}\n1 234,56`, text));
    expect(lost.result).toEqual(["1234,56"]);
    expect(lost.free).toBeGreaterThan(10);
  });

  it("un mot n'est jamais coupé entre deux paquets", async () => {
    const text = `${"a".repeat(59_998)} Dupontel ${"b".repeat(70_000)} fin`;
    expect(await wordRetention(text, text.replaceAll(" ", "\n"))).toBe(1);
    expect(await wordRetention(text, text.replace("Dupontel", "Dupont el"))).toBe(0.75);
    expect(hasWords(`${" - ".repeat(50_000)}mot`)).toBe(true);
    expect(hasWords(" . - \n ,")).toBe(false);
  });

  it("« Comparer » : deux versions toutes différentes", async () => {
    const pages = (start: string) => Array.from({ length: 6 }, (_, p) => page(1500, `${start}${p}`));
    const { result, free } = await turns(() => lineDiff(pages("ancien"), pages("neuf")));
    expect(result.filter((l) => l.op === "del")).toHaveLength(9000);
    expect(result.filter((l) => l.op === "add")).toHaveLength(9000);
    expect(free).toBeGreaterThan(4);
  });

  it("« Comparer » : deux longues versions presque pareilles sont comparées, seul ce qui change est rendu", async () => {
    const pages = Array.from({ length: 1000 }, (_, p) => `Page ${p}\n${"mot ".repeat(2200)}`);
    const other = pages.map((text, p) => (p % 50 ? text : `${text}\nligne ajoutée`));
    const changed = (await lineDiff(pages, other)).filter((l) => l.op !== "same");
    expect(changed).toHaveLength(20);
    expect(changed.every((l) => l.op === "add")).toBe(true);
  });

  it("« Comparer » : une page démesurée est refusée avec un message, jamais comparée en partie", async () => {
    const huge = page(4500, "ligne");
    await expect(lineDiff([huge], [page(4500, "autre")])).rejects.toThrow("comparez-les partie par partie");
    // La même page des deux côtés ne demande aucun travail.
    expect((await lineDiff([huge], [`${huge}\najout`])).filter((l) => l.op !== "same")).toEqual([
      { op: "add", page: 1, text: "ajout" },
    ]);
  });

  it("« Caviarder » : quarante mots cherchés dans tout le document", async () => {
    const terms = Array.from({ length: 40 }, (_, i) => `Personne${String.fromCharCode(97 + (i % 26))}x${i}`);
    const { result, free } = await turns(() => leftoverInAll(`${long(20_000)} PERSONNEBX27 fin`, terms));
    expect(result).toEqual(["Personnebx27"]);
    expect(free).toBeGreaterThan(20);
    const alone = await turns(() =>
      loneParts(
        Array.from({ length: 30 }, () => "M. Dupont"),
        ["Jean Dupont"],
      ),
    );
    expect(alone.result[0]!.pages).toHaveLength(30);
    expect(alone.free).toBeGreaterThan(25);
  });
});

describe("PDF en Word et en Excel : document trop long refusé avant de commencer (C13-202)", () => {
  const pages = (words: number) => Array.from({ length: 100 }, () => "mot ".repeat(words / 100));
  it("la personne sait quoi faire", () => {
    expect(() => refuseTooManyWords(pages(1_000_000), "excel")).toThrow("divisez-le avec « Diviser »");
    expect(() => refuseTooManyWords(pages(400_000), "word")).toThrow("divisez-le");
    expect(() => refuseTooManyWords(pages(400_000), "excel")).not.toThrow();
  });
});
