import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToReadableStream } from "react-dom/server";

const state = vi.hoisted(() => ({ session: null as unknown, suspended: false }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/app/login/actions", () => ({ logoutAction: async () => undefined }));
vi.mock("@/components/shell/installed-app-field", () => ({ InstalledAppField: () => null }));
vi.mock("@/components/pwa/offline-planning", () => ({ ClearOfflineCopy: () => "[copie effacée]" }));
vi.mock("@/lib/auth/session", () => ({ currentSession: async () => state.session }));
vi.mock("@/lib/services/platform/platform", () => ({
  SUSPENDED_MESSAGE: "Message de suspension",
  blockedBySuspension: async () => state.suspended,
}));
vi.mock("@/lib/services/account/my-account", () => ({
  DELETE_WORD: "SUPPRIMER",
  accountOverview: async () => ({ employee: false, deletion: "possible" }),
}));
vi.mock("@/app/(app)/profil/compte-formulaires", () => ({
  DeleteAccountForm: () => "[formulaire de suppression]",
  NameForm: () => null,
  PhotoForm: () => null,
}));
const { default: Page } = await import("@/app/sans-organisation/page");
const user = { id: "u", email: "camille@exemple.test", displayName: "Camille" };
// Le cadre de connexion lit l'appli qui demande la page : il se rend comme sur le serveur, en l'attendant.
const show = async () => new Response(await renderToReadableStream(await Page())).text();

/** Appli Planning, tour 39 : accès retiré pendant que le salarié utilise l'appli. */
describe("page « Votre accès est fermé »", () => {
  beforeEach(() => {
    state.session = { user, ctx: null, org: null };
    state.suspended = false;
  });
  it("dit quoi faire et avec quel compte, sans mot technique", async () => {
    const html = await show();
    expect(html).toContain("Votre accès est fermé");
    expect(html).toContain("camille@exemple.test");
    expect(html).toContain("Réessayer");
    expect(html).not.toContain("organisation");
    expect(html).toContain("[copie effacée]");
  });
  it("laisse copier ses données et supprimer son compte, mais pas quand la société est suspendue (C18-047)", async () => {
    const html = await show();
    expect(html).toContain("/profil/mes-donnees");
    expect(html).toContain("[formulaire de suppression]");
    state.suspended = true;
    expect(await show()).not.toContain("[formulaire de suppression]");
  });
  it("laisse entrer dès que l'accès est rouvert", async () => {
    state.session = { user, ctx: {}, org: {} };
    await expect(show()).rejects.toThrow("REDIRECT /");
  });
  it("garde l'explication d'une société suspendue", async () => {
    state.suspended = true;
    expect(await show()).toContain("Message de suspension");
  });
});
