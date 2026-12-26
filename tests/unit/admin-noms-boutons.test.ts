import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = "src/app/(app)/plateforme";
const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));

describe("Administration ALTAIR au lecteur d'écran (C14-173)", () => {
  it("dans une liste, le bouton d'une fenêtre dit de qui il s'agit", () => {
    const seen: string[] = [];
    const nameless: string[] = [];
    for (const f of files) {
      const source = readFileSync(join(ROOT, f), "utf8");
      for (const after of source.split(/<AdminDialog\b/).slice(1)) {
        const props = after.split("<ActionForm")[0]!;
        // Un numéro calculé (`lien-${a.id}`) : la fenêtre existe en plusieurs exemplaires.
        const id = /\bid=\{`([^`]*)\$\{/.exec(props)?.[1];
        if (!id) continue;
        seen.push(id);
        if (!props.includes("triggerLabel=")) nameless.push(`${f} : ${id}`);
      }
    }
    expect(seen.length).toBeGreaterThan(6);
    expect(nameless).toEqual([]);
  });
});
