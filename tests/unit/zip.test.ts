import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { collectStream, safeZipName, safeZipPart, zipStream } from "@/lib/files/zip";
import { csvCell, csvTable, exportCutLine, fileSlug } from "@/lib/web/csv";

describe("ZIP : noms sûrs", () => {
  it("neutralise séparateurs, caractères interdits, remontées et contrôles", () => {
    expect(safeZipName(["..", "../../etc", "passwd"])).toBe("_/_.._etc/passwd");
    expect(safeZipName(["/racine", 'a:b*c?d"e<f>g|h\u0001.pdf'])).toBe("_racine/a_b_c_d_e_f_g_h_.pdf");
    expect(safeZipName(["Le Bistrot", "Contrôles", "2026-11-28 Extincteurs [abcd1234] v2.pdf"])).toBe(
      "Le Bistrot/Contrôles/2026-11-28 Extincteurs [abcd1234] v2.pdf",
    );
    expect(safeZipPart("")).toBe("_");
    expect(safeZipName(["x"]).startsWith("/")).toBe(false);
  });
  it("tronque à 120 caractères en gardant l'extension et dédoublonne « (2) »", () => {
    const long = safeZipPart(`${"a".repeat(200)}.pdf`, true);
    expect(long).toHaveLength(120);
    expect(long.endsWith(".pdf")).toBe(true);
    const used = new Set<string>();
    expect(safeZipName(["E", "doc.pdf"], used)).toBe("E/doc.pdf");
    expect(safeZipName(["E", "DOC.pdf"], used)).toBe("E/DOC (2).pdf");
    expect(safeZipName(["E", "doc.pdf"], used)).toBe("E/doc (3).pdf");
  });
});

describe("ZIP : flux", () => {
  it("aller-retour : contenus identiques (rangés tels quels ou compressés), noms accentués", async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3, 255]);
    async function* gen() {
      yield { name: "index.csv", bytes: new TextEncoder().encode("a;b\r\n1;2"), compress: true };
      yield { name: "Établissement/Contrôles/fichier.pdf", bytes: pdf };
    }
    const zip = await collectStream(zipStream(gen()));
    const out = unzipSync(zip);
    expect(Object.keys(out).sort()).toEqual(["index.csv", "Établissement/Contrôles/fichier.pdf"]);
    expect([...out["Établissement/Contrôles/fichier.pdf"]!]).toEqual([...pdf]);
    expect(strFromU8(out["index.csv"]!)).toBe("a;b\r\n1;2");
  });
  it("gros CSV par morceaux : contenu exact, vraiment compressé (C10-021)", async () => {
    const part = (i: number) =>
      new TextEncoder().encode(
        Array.from({ length: 4000 }, (_, k) => `${i};${k};${(i * 7919 + k * 104729) % 99991}`).join("\r\n") + "\r\n",
      );
    const all = Array.from({ length: 20 }, (_, i) => part(i));
    async function* gen() {
      yield {
        name: "gros.csv",
        parts: (async function* () {
          yield* all;
        })(),
        compress: true,
      };
      yield { name: "vide.txt", bytes: new Uint8Array(0), compress: true };
      yield { name: "fin.txt", bytes: new TextEncoder().encode("fin"), compress: true };
    }
    const zip = await collectStream(zipStream(gen()));
    const out = unzipSync(zip);
    expect(Buffer.from(out["gros.csv"]!).equals(Buffer.concat(all))).toBe(true);
    expect(out["vide.txt"]).toHaveLength(0);
    expect(strFromU8(out["fin.txt"]!)).toBe("fin");
    expect(zip.length).toBeLessThan(Buffer.concat(all).length / 2);
  });
  it("téléchargement interrompu au milieu d'un CSV : la lecture s'arrête", async () => {
    let closed = false;
    async function* parts() {
      try {
        for (let i = 0; ; i++) yield new TextEncoder().encode(`${i};${Math.imul(i, 2654435761)}\r\n`.repeat(5000));
      } finally {
        closed = true;
      }
    }
    const reader = zipStream([{ name: "sans-fin.csv", parts: parts(), compress: true }]).getReader();
    for (let i = 0; i < 3; i++) expect((await reader.read()).done).toBe(false);
    await reader.cancel();
    expect(closed).toBe(true);
  });
  it("archive vide valide", async () => {
    expect(Object.keys(unzipSync(await collectStream(zipStream([]))))).toEqual([]);
  });
});

describe("CSV partagé", () => {
  it("neutralise les formules, échappe guillemets et séparateurs, BOM en tête", () => {
    expect(csvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
    expect(csvCell("+33 6")).toBe("'+33 6");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell('a;"b"')).toBe('"a;""b"""');
    expect(csvCell(12)).toBe("12");
    // Un nombre négatif garde son signe sans apostrophe ; une vraie formule reste neutralisée.
    expect(csvCell("-18,5 °C")).toBe("-18,5 °C");
    expect(csvCell("-1+1")).toBe("'-1+1");
    expect(csvCell("a\rb")).toBe('"a\rb"');
    expect(csvCell(null)).toBe("");
    const t = csvTable(["Nom", "Montant"], [["=1+1", "1250.0000"]]);
    expect(t.startsWith("﻿Nom;Montant\r\n")).toBe(true);
    expect(t).toContain("'=1+1;1250.0000");
  });
});

describe("fichier en morceaux (PERF-04, export complet en flux)", () => {
  it("un gros CSV ajouté morceau par morceau donne le même fichier, suivi d'un fichier entier", async () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `ligne ${i};${i * 3}`);
    async function* parts() {
      for (let i = 0; i < lines.length; i += 700)
        yield new TextEncoder().encode(
          lines
            .slice(i, i + 700)
            .map((l) => (i ? "\r\n" : "") + l)
            .join(i ? "" : "\r\n"),
        );
    }
    const zip = await collectStream(
      zipStream([
        { name: "a.csv", parts: parts(), compress: true },
        { name: "b.txt", bytes: new TextEncoder().encode("fin") },
      ]),
    );
    const out = unzipSync(zip);
    expect(strFromU8(out["a.csv"]!)).toBe(lines.join("\r\n"));
    expect(strFromU8(out["b.txt"]!)).toBe("fin");
  });
});

describe("exports CSV", () => {
  it("un export coupé le dit sur sa dernière ligne", () => {
    expect(exportCutLine(9, 10)).toEqual([]);
    expect(exportCutLine(10, 10)[0]).toMatch(/Export limité à 10 lignes/);
  });
  it("nom de fichier sans accent cassé", () => {
    expect(fileSlug("Café de l'Été")).toBe("cafe-de-l-ete");
    expect(fileSlug("北京")).toBe("restaurant");
  });
});
