import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HaccpError } from "@/lib/haccp/errors";

/** C01-379 : la tablette de cuisine n'a pas de bouton pour recharger ; un refus dit de rouvrir la page. */
describe("HACCP : « rouvrez la page », jamais « rechargez »", () => {
  it("la suite ajoutée à un refus sec dit de rouvrir la page", () => {
    expect(new HaccpError("Relevé introuvable.", { code: "introuvable" })).toMatchObject({
      message: "Relevé introuvable. Rouvrez la page : elle a changé entre-temps.",
      code: "introuvable",
    });
    expect(new HaccpError("Zone inconnue.").message).toBe("Zone inconnue. Rouvrez la page, puis recommencez.");
    expect(new HaccpError("Ce relevé est déjà annulé.").message).toBe("Ce relevé est déjà annulé.");
  });

  it("aucun texte HACCP ne demande de recharger", () => {
    const seen = globSync(["src/lib/services/haccp/**/*.ts", "src/app/(app)/haccp/**/*.{ts,tsx}"]).filter((f) =>
      /rechargez la page/i.test(readFileSync(f, "utf8")),
    );
    expect(seen).toEqual([]);
  });
});
