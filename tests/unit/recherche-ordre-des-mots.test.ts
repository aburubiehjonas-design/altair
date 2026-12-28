import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { longListFound } from "@/components/ui/long-list";
import { searchKey } from "@/lib/search/pages";

describe("recherche : les mots dans n'importe quel ordre (C11-163)", () => {
  it("une longue liste trouve « Dupont Marie », avec un espace de trop", () => {
    const noms = ["Marie Dupont", "Marie Martin", "Paul Dupont"].map(searchKey);
    for (const q of ["Dupont Marie", "marie  dupont", " MARIE DUPONT ", "marie\u00a0dupont"])
      expect(longListFound(noms, q), q).toEqual([0]);
  });

  it("aucun écran ne compare la phrase entière : `trouveMots`, pas `trouve`", () => {
    const fautes = ["src/app", "src/components", "src/lib/services/team"].flatMap((d) =>
      readdirSync(d, { recursive: true, encoding: "utf8" })
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => join(d, f))
        .filter((f) =>
          /import \{[^}]*\btrouve\b[^}]*\} from "@\/lib\/format\/sans-accent"/.test(readFileSync(f, "utf8")),
        ),
    );
    expect(fautes).toEqual([]);
  });
});
