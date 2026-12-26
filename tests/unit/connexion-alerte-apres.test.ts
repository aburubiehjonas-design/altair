import { beforeEach, expect, it, vi } from "vitest";

// Connexion refusée : le titulaire est prévenu après la réponse (C13-197).
const m = vi.hoisted(() => ({
  apres: [] as (() => Promise<unknown>)[],
  login: vi.fn(),
  cible: vi.fn(async () => "org"),
  envoi: vi.fn(),
}));
vi.mock("next/server", () => ({ after: (f: () => Promise<unknown>) => void m.apres.push(f) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/db/tenant", () => ({ withoutTenant: (f: () => unknown) => f() }));
vi.mock("@/lib/services/core/auth", () => ({ login: m.login, getSession: vi.fn(), logout: vi.fn() }));
vi.mock("@/lib/services/core/notification-appareils", () => ({ forgetNativeDevice: vi.fn() }));
vi.mock("@/lib/services/platform/platform-admin", () => ({ endAssistance: vi.fn() }));
vi.mock("@/lib/services/platform/platform", () => ({ SUSPENDED_MESSAGE: "" }));
vi.mock("@/lib/services/account/account", () => ({ completeMfaLogin: vi.fn() }));
vi.mock("@/lib/services/account/login-devices", () => ({ linkSessionDevice: vi.fn(), noteLoginDevice: vi.fn() }));
vi.mock("@/lib/services/account/security-alerts", () => ({
  alertAccountTargeted: m.cible,
  alertPlatformBurst: vi.fn(),
}));
vi.mock("@/lib/web/mail-after", () => ({ deliverAfterResponse: m.envoi }));
vi.mock("@/lib/auth/session", () => ({ requestMeta: async () => ({ ip: null }), readDeviceToken: async () => null }));

const { loginAction } = await import("@/app/login/actions");
const essai = () => {
  const f = new FormData();
  f.set("email", "nom@exemple.fr");
  f.set("password", "Mauvais-mot-9");
  return loginAction({ error: null, email: "" }, f);
};

beforeEach(() => {
  m.apres.length = 0;
  vi.clearAllMocks();
});

it("compte visé : le refus part d'abord, l'alerte ensuite", async () => {
  m.login.mockResolvedValue({ ok: false, reason: "invalid", alert: { accountUserId: "u", burst: false } });
  expect((await essai()).error).toContain("Identifiant ou mot de passe incorrect");
  expect(m.cible).not.toHaveBeenCalled();
  await m.apres[0]!();
  expect(m.cible).toHaveBeenCalledWith("u");
  expect(m.envoi).toHaveBeenCalledWith("org");
});

it("adresse inconnue : même refus, aucune alerte", async () => {
  m.login.mockResolvedValue({ ok: false, reason: "invalid" });
  expect((await essai()).error).toContain("Identifiant ou mot de passe incorrect");
  expect(m.apres).toHaveLength(0);
});
