/**
 * Audit 360° (C14-001) : une action de l'administration qui exige le code à 6 chiffres (`adminCodeError`) doit être appelée
 * par un formulaire qui le demande (`AdminCodeField`). Sans le champ, l'action répond « Code incorrect » à chaque essai :
 * ouvrir ou fermer les inscriptions et changer la boîte d'envoi étaient impossibles depuis la v0.602.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.join(process.cwd(), "src/app/(app)/plateforme");
const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).map((f) => path.join(ROOT, f));
const read = (ext: RegExp) => files.filter((f) => ext.test(f)).map((f) => ({ f, src: readFileSync(f, "utf8") }));

/** Actions exportées dont le corps (ou la fonction locale qu'elles appellent avec `true`) demande le code. */
function protectedActions(): string[] {
  const out: string[] = [];
  for (const { src } of read(/actions\.ts$/)) {
    const parts = src.split(/(?=^(?:export )?async function )/m);
    const guardedHelpers = parts
      .filter((p) => /^async function/.test(p) && p.includes("adminCodeError("))
      .map((p) => /function (\w+)/.exec(p)![1]!);
    for (const p of parts) {
      const name = /^export async function (\w+)/.exec(p)?.[1];
      if (!name) continue;
      if (p.includes("adminCodeError(") || guardedHelpers.some((h) => new RegExp(`${h}\\([^)]*true\\)`).test(p)))
        out.push(name);
    }
  }
  return out;
}

describe("code à 6 chiffres de l'administration", () => {
  const actions = protectedActions();
  it("repère les actions protégées", () => {
    expect(actions).toEqual(
      expect.arrayContaining(["setSignupOpenAction", "setPlatformMailAction", "addEstablishmentToGroupAction"]),
    );
  });
  it.each(actions)("%s : chaque formulaire demande le code", (name) => {
    const forms = read(/\.tsx$/).flatMap(({ f, src }) =>
      // Un formulaire = du « <ActionForm » à sa fin, ou au formulaire suivant quand il n'a pas de contenu.
      src
        .split(/(?=<ActionForm\b)/)
        .slice(1)
        .map((x) => x.split("</ActionForm>")[0]!)
        .filter((x) => x.includes(`action={${name}}`))
        .map((x) => ({ f: path.relative(ROOT, f), ok: x.includes("<AdminCodeField") })),
    );
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.filter((x) => !x.ok)).toEqual([]);
  });
});
