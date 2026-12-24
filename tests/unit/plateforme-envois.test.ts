import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(`src/app/(app)/plateforme/${f}`, "utf8");

/** C14-043 : réponse perdue par le réseau, l'administrateur renvoie ; le client recevait la même réponse deux fois. */
describe("administration : un geste renvoyé après une coupure n'est fait qu'une fois", () => {
  it.each([
    ["demandes/[id]/page.tsx", "demandes/actions.ts", "answerRequestAction"],
    ["demandes/[id]/page.tsx", "demandes/actions.ts", "closeWithoutAnswerAction"],
    ["groupes/page.tsx", "groupes/actions.ts", "createGroupAction"],
    ["groupes/[id]/page.tsx", "groupes/actions.ts", "addGroupManagerAction"],
    ["comptes/page.tsx", "comptes/actions.ts", "sendAccountResetLinkAction"],
  ])("%s", (page, actions, nom) => {
    const formulaire = lire(page)
      .split("<ActionForm")
      .find((b) => b.includes(`action={${nom}}`))!;
    expect(formulaire.slice(0, 300)).toContain("uneFois");
    const corps = lire(actions).split(`export async function ${nom}`)[1]!.split("export async function")[0]!;
    expect(corps).toContain("return uneSeuleFois(f, ");
  });
});
