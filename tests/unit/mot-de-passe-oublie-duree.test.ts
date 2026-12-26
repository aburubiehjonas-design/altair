import { beforeEach, expect, it, vi } from "vitest";

// Mot de passe oublié : la réponse part avant toute recherche du compte (C13-197).
const apres: (() => Promise<void>)[] = [];
const demande = vi.fn();
const envoi = vi.fn();
vi.mock("next/server", () => ({ after: (f: () => Promise<void>) => void apres.push(f) }));
vi.mock("@/lib/auth/session", () => ({ requestMeta: async () => ({ ip: "10.0.0.1", userAgent: null }) }));
vi.mock("@/lib/db/tenant", () => ({ withoutTenant: (f: () => unknown) => f() }));
vi.mock("@/lib/services/account/password-reset", () => ({ requestPasswordReset: demande }));
vi.mock("@/lib/web/mail-after", () => ({ deliverAfterResponse: envoi }));

const { forgotAction } = await import("@/app/mot-de-passe-oublie/actions");
const envoyer = (email: string) => {
  const f = new FormData();
  f.set("email", email);
  return forgotAction({ done: false, error: null }, f);
};

beforeEach(() => {
  apres.length = 0;
  demande.mockReset();
  envoi.mockReset();
});

it("répond avant de chercher le compte, puis envoie le lien", async () => {
  demande.mockResolvedValue({ ok: true, sent: true, organizationId: "org" });
  expect(await envoyer("nom@exemple.fr")).toEqual({ done: true, error: null });
  expect(demande).not.toHaveBeenCalled();
  await apres[0]!();
  expect(demande).toHaveBeenCalledWith("nom@exemple.fr", { ip: "10.0.0.1", userAgent: null });
  expect(envoi).toHaveBeenCalledWith("org");
});

it("compte inconnu : même réponse, rien n'est envoyé", async () => {
  demande.mockResolvedValue({ ok: true, sent: false });
  expect(await envoyer("inconnu@exemple.fr")).toEqual({ done: true, error: null });
  await apres[0]!();
  expect(envoi).not.toHaveBeenCalled();
});

it("une panne reste dans le journal, sans rien changer à la réponse", async () => {
  const journal = vi.spyOn(console, "error").mockImplementation(() => {});
  demande.mockRejectedValue(new Error("base coupée"));
  expect((await envoyer("nom@exemple.fr")).done).toBe(true);
  await expect(apres[0]!()).resolves.toBeUndefined();
  expect(journal).toHaveBeenCalledOnce();
  journal.mockRestore();
});

it("nom d'utilisateur : accepté comme à la connexion, même réponse (C18-075)", async () => {
  demande.mockResolvedValue({ ok: true, sent: false });
  expect(await envoyer(" paul.durand ")).toEqual({ done: true, error: null });
  await apres[0]!();
  expect(demande).toHaveBeenCalledWith("paul.durand", { ip: "10.0.0.1", userAgent: null });
});

it("saisie mal écrite : refusée tout de suite, rien n'est lancé", async () => {
  for (const v of ["nom@", "", "ab", "paul durand", "a".repeat(31)])
    expect((await envoyer(v)).error, v).toContain("nom d'utilisateur");
  expect(apres).toHaveLength(0);
});
