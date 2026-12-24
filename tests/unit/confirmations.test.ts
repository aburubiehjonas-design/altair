import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { confirmTexts } from "@/components/ui/confirm-dialog";

/** Audit 360°, chantier 17, tour 11 : « Supprimer ? » ne suffit pas, la question dit aussi ce qui se passe ensuite. */
describe("questions avant une suppression", () => {
  it("chaque confirmation dit la conséquence, pas seulement le geste", () => {
    const bare = globSync("src/**/*.tsx")
      .filter((f) => !f.includes("/plateforme/"))
      .flatMap((f) =>
        [...readFileSync(f, "utf8").matchAll(/confirm=(?:"([^"]+)"|\{`((?:[^`$]|\$\{[^}]*\})+)`\})/g)]
          .map((m) => m[1] ?? m[2]!)
          .filter(
            (q) => !/^Signer |Continuer \?$/.test(q) && /\?\s*$/.test(q) && !/\?.+\?\s*$|, |définitivement/.test(q),
          )
          .map((q) => `${f} : ${q}`),
      );
    expect(bare).toEqual([]);
  });

  it("la question en titre, la conséquence dessous", () => {
    expect(confirmTexts({ message: "Supprimer cette prime ? Elle ne compte plus." })).toEqual({
      title: "Supprimer cette prime\u00a0?",
      message: "Elle ne compte plus.",
      dismiss: "Annuler",
    });
    expect(confirmTexts({ message: "Les bons vides seront retirés." }).title).toBe("Confirmer");
    expect(confirmTexts({ title: "Retirer ?", message: "Tout part. Sûr ? Oui." }).message).toBe(
      "Tout part. Sûr\u00a0? Oui.",
    );
  });

  it("jamais deux boutons « Annuler » : « Annuler l'entretien ? » se quitte avec « Revenir »", () => {
    expect(confirmTexts({ message: "Annuler cet entretien ? Il sort de la liste." }).dismiss).toBe("Revenir");
  });
});
