import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Un bouton d'envoi posé à côté d'une zone de saisie envoyait l'ancien texte (tour 53 de l'appli Marketing). */
const bloc = (page: string, action: string) => {
  const s = readFileSync(`src/app/(app)/reputation/${page}`, "utf8");
  const i = s.indexOf(`action={${action}}`);
  expect(i, action).toBeGreaterThan(0);
  return { s, form: s.slice(i, s.indexOf("</ActionForm>", i)) };
};

describe("une correction non enregistrée arrête l'envoi", () => {
  it.each([
    ["[id]/page.tsx", "publishNowAction", "reponse-prevue"],
    ["actualites/[id]/page.tsx", "approveGooglePostAction", "modifier-actualite"],
    ["actualites/[id]/page.tsx", "publishGooglePostNowAction", "modifier-actualite"],
    ["actualites/[id]/page.tsx", "retryGooglePostAction", "modifier-actualite"],
  ])("%s : %s", (page, action, zone) => {
    const { s, form } = bloc(page, action);
    expect(form).toContain(`<EnregistrerDabord zone="${zone}"`);
    expect(s).toContain(`id="${zone}"`);
  });
});
