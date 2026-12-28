import { describe, expect, it } from "vitest";
import { lirePage } from "../lire-page";

/** Un bouton d'envoi posé à côté d'une zone de saisie envoyait l'ancien texte (tour 53 de l'appli Marketing). */
const bloc = (page: string, action: string) => {
  const s = lirePage(`src/app/(app)/${page}`);
  const i = s.indexOf(`action={${action}}`);
  expect(i, action).toBeGreaterThan(0);
  return { s, form: s.slice(i, s.indexOf("</ActionForm>", i)) };
};

describe("une correction non enregistrée arrête l'envoi", () => {
  it.each([
    ["reputation/[id]/page.tsx", "publishNowAction", "reponse-prevue"],
    ["reputation/actualites/[id]/page.tsx", "approveGooglePostAction", "modifier-actualite"],
    ["reputation/actualites/[id]/page.tsx", "publishGooglePostNowAction", "modifier-actualite"],
    ["reputation/actualites/[id]/page.tsx", "retryGooglePostAction", "modifier-actualite"],
    ["reseaux-sociaux/[id]/page.tsx", "approvePostAction", "modifier-publication"],
    ["reseaux-sociaux/[id]/page.tsx", "retryPostAction", "modifier-publication"],
  ])("%s : %s", (page, action, zone) => {
    const { s, form } = bloc(page, action);
    expect(form).toContain(`<EnregistrerDabord zone="${zone}"`);
    expect(s).toContain(`id="${zone}"`);
  });
});
