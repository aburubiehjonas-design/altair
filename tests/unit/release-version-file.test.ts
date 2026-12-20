import { describe, expect, it } from "vitest";
import { compareVersionsDesc, parseVersionFile, VersionFileError } from "@/lib/releases/version-file";

const ok = `---
version: 0.644.0
date: 2026-12-20
titre: Un titre
---

# Nouveautés
- Première ligne. → /nouveautes
- Deuxième ligne
  qui continue.

# Corrigé
- Une réparation.

# Détail technique
Texte **libre**.

- avec une liste.
`;

describe("fiche de version (versions/<version>.md)", () => {
  it("lit l'en-tête, les nouveautés avec ou sans lien, les corrections et le détail", () => {
    const f = parseVersionFile(ok);
    expect(f.note).toEqual({
      version: "0.644.0",
      date: "2026-12-20",
      title: "Un titre",
      highlights: [{ text: "Première ligne.", href: "/nouveautes" }, { text: "Deuxième ligne qui continue." }],
      fixes: ["Une réparation."],
    });
    expect(f.detail).toBe("Texte **libre**.\n\n- avec une liste.");
  });
  it("« Corrigé » et « Détail technique » sont facultatifs, fins de ligne Windows acceptées", () => {
    const f = parseVersionFile(
      "---\r\nversion: 1.0.0\r\ndate: 2027-01-02\r\ntitre: T\r\n---\r\n# Nouveautés\r\n- X\r\n",
    );
    expect(f.note).toEqual({ version: "1.0.0", date: "2027-01-02", title: "T", highlights: [{ text: "X" }] });
    expect(f.detail).toBe("");
  });
  it.each([
    ["sans en-tête", "# Nouveautés\n- X\n"],
    ["version invalide", ok.replace("0.644.0", "0.644")],
    ["date invalide", ok.replace("2026-12-20", "20/12/2026")],
    ["sans titre", ok.replace("titre: Un titre", "")],
    ["sans nouveauté", ok.replace(/# Nouveautés[\s\S]*?# Corrigé/, "# Nouveautés\n\n# Corrigé")],
    ["section inconnue", ok.replace("# Corrigé", "# Divers")],
    ["section en double", `${ok}\n# Corrigé\n- Y\n`],
    ["ligne sans puce", ok.replace("- Une réparation.", "Une réparation.")],
    ["lien externe ignoré : reste dans le texte", null],
  ])("refuse : %s", (_, src) => {
    if (src === null) {
      const f = parseVersionFile(ok.replace("→ /nouveautes", "→ https://exemple.fr"));
      expect(f.note.highlights[0]).toEqual({ text: "Première ligne. → https://exemple.fr" });
      return;
    }
    expect(() => parseVersionFile(src, "versions/x.md")).toThrow(VersionFileError);
  });
  it("ordre des versions, la plus récente d'abord, nombres et non texte", () => {
    expect(["0.9.0", "0.644.0", "0.64.10", "0.644.1"].sort(compareVersionsDesc)).toEqual([
      "0.644.1",
      "0.644.0",
      "0.64.10",
      "0.9.0",
    ]);
  });
});

describe("lecture du dossier versions/", () => {
  it("dossier absent : aucune fiche ; fiche illisible : écartée sur le serveur, refusée en test", async () => {
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { loadVersionFiles } = await import("@/lib/releases");
    expect(loadVersionFiles(join(tmpdir(), "altair-versions-absent"))).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), "altair-versions-"));
    writeFileSync(join(dir, "1.0.0.md"), ok.replace("0.644.0", "1.0.0"));
    writeFileSync(join(dir, "1.0.1.md"), "pas une fiche");
    writeFileSync(join(dir, "1.0.2.md"), ok);
    writeFileSync(join(dir, "README.md"), "# ignoré");
    expect(() => loadVersionFiles(dir)).toThrow();
    const err = console.error;
    console.error = () => {};
    try {
      expect(loadVersionFiles(dir, false).map((f) => f.note.version)).toEqual(["1.0.0"]);
    } finally {
      console.error = err;
    }
  });
});
