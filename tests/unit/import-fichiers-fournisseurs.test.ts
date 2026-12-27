import { describe, expect, it } from "vitest";
import { MAX_IMPORT_FILES, mergeImportFiles } from "@/lib/purchasing/import-files";

const f = (name: string, version = 1) => ({ name, version });

describe("fichiers déposés pour importer les fournisseurs (C03-330)", () => {
  it("un fichier corrigé, redéposé sous le même nom, remplace l'ancien", () => {
    const r = mergeImportFiles([f("a.xlsx"), f("b.xlsx")], [f("a.xlsx", 2)]);
    expect(r.files).toEqual([f("a.xlsx", 2), f("b.xlsx")]);
    expect(r.notice).toBeNull();
  });
  it("les fichiers au-delà du maximum sont nommés", () => {
    const noms = Array.from({ length: MAX_IMPORT_FILES + 2 }, (_, i) => f(`f${i + 1}.csv`));
    const r = mergeImportFiles([], noms);
    expect(r.files).toHaveLength(MAX_IMPORT_FILES);
    expect(r.notice).toContain("2 fichiers non lus (f6.csv, f7.csv)");
  });
});
