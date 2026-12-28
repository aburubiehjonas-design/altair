import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/pwa/app-file-link", () => ({
  readAppFileToken: () => ({ u: "u", o: "o", p: "/haccp/dossier/pdf?e=1", e: null }),
}));
const { logout } = vi.hoisted(() => ({ logout: vi.fn(async () => undefined) }));
vi.mock("@/lib/services/core/auth", () => ({ createFileReadSession: async () => "session-secrete", logout }));
vi.mock("@/lib/auth/session", () => ({ SESSION_COOKIE: "s" }));
import { GET } from "@/app/ouvrir/[token]/route";

const ouvrir = async (r: Response) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => r),
  );
  const res = await GET(new Request("https://www.altair.paris/ouvrir/jeton"), {
    params: Promise.resolve({ token: "jeton" }),
  });
  return { status: res.status, texte: await res.text() };
};
afterEach(() => {
  vi.unstubAllGlobals();
  logout.mockClear();
});

describe("fichier refusé, ouvert depuis une application des stores (HACCP, tour 180)", () => {
  it("dit la vraie raison, et ferme la session de lecture", async () => {
    const r = await ouvrir(new Response("Trop d'enregistrements <b>ici</b>", { status: 422 }));
    expect(r.status).toBe(422);
    expect(r.texte).toContain("Trop d'enregistrements &lt;b&gt;ici&lt;/b&gt;. Revenez dans l'application ALTAIR.");
    expect(r.texte).not.toContain("pas ouvert à votre compte");
    expect(logout).toHaveBeenCalledOnce();
  });
  it("un manque de droit, une page de connexion ou une page HTML gardent le message général", async () => {
    for (const r of [
      new Response("Accès refusé", { status: 403 }),
      new Response(null, { status: 303, headers: { location: "/login" } }),
      new Response("<p>détail</p>", { status: 422, headers: { "Content-Type": "text/html" } }),
      new Response("x".repeat(601), { status: 422 }),
    ]) {
      const { status, texte } = await ouvrir(r);
      expect(status).toBe(403);
      expect(texte).toContain("pas ouvert à votre compte");
      expect(texte).not.toContain("détail");
    }
  });
});
