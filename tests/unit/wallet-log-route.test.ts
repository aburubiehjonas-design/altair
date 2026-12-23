import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/wallet/apple/ws/v1/log/route";

const send = (body: string) =>
  POST(new Request("http://localhost/api/wallet/apple/ws/v1/log", { method: "POST", body }));

afterEach(() => vi.restoreAllMocks());

describe("journal Apple Wallet (adresse publique, audit Marketing 23/12)", () => {
  it("un message ne fabrique pas de fausse ligne dans le journal", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await send(JSON.stringify({ logs: ["erreur\n[admin] connexion réussie\r\u0000fin"] }));
    expect(r.status).toBe(200);
    const line = warn.mock.calls[0]!.join(" ");
    expect(line).not.toMatch(/[\r\n\u0000]/);
    expect(line).toContain("erreur [admin] connexion réussie fin");
  });

  it("un corps trop gros ou illisible est ignoré sans erreur", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await send(JSON.stringify({ logs: ["x".repeat(20_000)] }))).status).toBe(200);
    expect((await send("{pas du json")).status).toBe(200);
    expect(warn).not.toHaveBeenCalled();
  });
});
