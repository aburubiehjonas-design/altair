import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { archiveSites, type ArchiveRow } from "@/lib/haccp/archives";

const row = (o: Partial<ArchiveRow>): ArchiveRow => ({
  id: "a",
  sourceEstablishmentId: "s1",
  establishmentName: "Bistrot Exemple",
  bytes: 1000,
  periodFrom: "2025-01-01",
  periodTo: "2025-06-30",
  createdAt: new Date("2026-03-02T10:00:00Z"),
  ...o,
});

describe("Archives HACCP par établissement (C01-233)", () => {
  it("réunit les dossiers d'un même établissement, dans l'ordre des dates", () => {
    const [site, ...rest] = archiveSites([
      row({ id: "b", periodFrom: "2025-07-01", periodTo: "2025-12-31" }),
      row({ id: "a" }),
    ]);
    expect(rest).toEqual([]);
    expect(site).toMatchObject({ name: "Bistrot Exemple", from: "2025-01-01", to: "2025-12-31" });
    expect(site!.documents.map((d) => d.title)).toEqual(["Du 01/01/2025 au 30/06/2025", "Du 01/07/2025 au 31/12/2025"]);
  });

  it("deux établissements du même nom restent séparés, le dernier archivé d'abord", () => {
    const sites = archiveSites([row({}), row({ sourceEstablishmentId: "s2", createdAt: new Date("2026-05-01") })]);
    expect(sites.map((s) => s.id)).toEqual(["s2", "s1"]);
  });

  it("un fichier importé rejoint son établissement sous son nom de fichier, sans fausse période", () => {
    const [site] = archiveSites([
      row({}),
      row({
        id: "f",
        establishmentName: "Bistrot Exemple · fichier importé « releves 2024.pdf », dates non lues, importé le",
        periodFrom: "2026-02-03",
        periodTo: "2026-02-03",
      }),
      row({
        id: "g",
        establishmentName: "Bistrot Exemple · fichier importé « huiles.pdf »",
        periodFrom: "2024-01-01",
        periodTo: "2024-12-31",
      }),
    ]);
    expect(site!.name).toBe("Bistrot Exemple");
    expect(site).toMatchObject({ from: "2024-01-01", to: "2025-06-30" });
    expect(site!.documents.find((d) => d.id === "f")).toMatchObject({
      title: "releves 2024.pdf",
      detail: "Fichier importé le 03/02/2026, dates non lues",
    });
    expect(site!.documents.find((d) => d.id === "g")!.detail).toBe("Fichier importé · du 01/01/2024 au 31/12/2024");
  });
});

describe("Mise en page HACCP (C01-232, C01-234)", () => {
  const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
  it("à l'ordinateur, la phrase d'explication n'est plus coupée sans recours", () => {
    expect(css).not.toMatch(/\[data-page-desc\][^}]*line-clamp/);
  });
  it("une liste repliée partout peut commencer à 10 lignes", () => {
    expect(css).toContain('[data-more-partout][data-step="10"] tbody > tr:nth-child(n + 11)');
  });
});

describe("Registres au téléphone (C01-237)", () => {
  const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
  it("les libellés utilisent une couleur qui existe", () => {
    // `--muted` n'est défini nulle part : les libellés sortaient aussi foncés que les valeurs.
    expect(css).not.toContain("var(--muted)");
  });
  it("la pastille « ? » garde sa forme ronde", () => {
    expect(css).toMatch(/a\.inline-flex\):not\(\[data-touch-halo\]\) \{ min-height: 44px/);
  });
});
