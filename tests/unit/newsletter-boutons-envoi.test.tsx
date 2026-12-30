/** Page d'une newsletter : aucun bouton d'envoi que le service refuserait à coup sûr (C12-307). */
import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));
vi.mock("@/app/(app)/marketing/actions", () => ({
  deleteCampaignAction: vi.fn(),
  duplicateCampaignAction: vi.fn(),
  resendCampaignAction: vi.fn(),
  sendCampaignAction: vi.fn(),
  stopCampaignAction: vi.fn(),
  suiteCampaignAction: vi.fn(),
  testCampaignAction: vi.fn(),
}));
vi.mock("@/components/ui/action-form", () => ({
  ActionForm: ({ submit }: { submit: string }) => <button>{submit}</button>,
}));
import { Envoi } from "@/app/(app)/marketing/[id]/campagne-parties";

const boutons = (mail: boolean, isDemo: boolean, audienceCount = 3, possibles = 400) => {
  const c = {
    id: "c1",
    establishmentId: "e1",
    subject: "Noël",
    body: "Texte",
    segment: "accord",
    audienceCount,
    possibles,
    updatedAt: new Date(0),
  };
  const html = renderToStaticMarkup(<Envoi c={c as never} mail={mail} isDemo={isDemo} email="a@b.test" />);
  return { html, noms: [...html.matchAll(/<button>([^<]*)</g)].map((m) => m[1]) };
};

it("boîte reliée : test et envoi proposés", () => {
  expect(boutons(true, false).noms).toEqual(["M&#x27;envoyer un test", "Envoyer à 3 clients"]);
});

it("boîte non reliée : aucun bouton, un lien vers les réglages", () => {
  const { html, noms } = boutons(false, false);
  expect(noms).toEqual([]);
  expect(html).toContain('href="/administration/connexions?e=e1"');
});

it("démonstration : le test seulement", () => {
  expect(boutons(true, true).noms).toEqual(["M&#x27;envoyer un test"]);
});

it("plus de clients que Gmail n'en accepte aujourd'hui : une partie, la suite annoncée (C04-435)", () => {
  const { html, noms } = boutons(true, false, 520);
  expect(noms).toEqual(["M&#x27;envoyer un test", "Envoyer à 400 clients sur 520"]);
  expect(html).toContain("sans récrire à ceux qui");
  // Limite du jour atteinte : pas de bouton qui échoue à coup sûr.
  expect(boutons(true, false, 3, 0).noms).toEqual(["M&#x27;envoyer un test"]);
});
