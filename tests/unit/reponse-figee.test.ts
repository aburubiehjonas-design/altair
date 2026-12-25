import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { listClosures } from "@/lib/cashpad/client";
import { pannePassagere } from "@/lib/integrations/health";
import { liveClubReader } from "@/lib/integrations/club-groupes";
import { pennylaneGet, pennylaneWrite } from "@/lib/pennylane/client";

// Audit 360°, chantier 12, tour 31 (C12-109) : un service extérieur commence à répondre, puis se fige.
let serveur: Server;
let ici: string;
const vraiFetch = globalThis.fetch;
const vraiDelai = AbortSignal.timeout.bind(AbortSignal);

beforeAll(async () => {
  serveur = createServer((_q, r) => {
    r.writeHead(200, { "Content-Type": "application/json" });
    r.write('{"data": ['); // la suite n'arrive jamais
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  ici = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}/`;
});
afterEach(() => void vi.restoreAllMocks());
afterAll(() => {
  serveur.closeAllConnections();
  serveur.close();
});

/** Appels dirigés vers le serveur figé, délai raccourci. */
function figer() {
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => vraiFetch(ici, init));
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => vraiDelai(200));
}
const auPlus = <T>(p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_ok, ko) => setTimeout(() => ko(new Error("attente sans fin")), 3_000))]);

describe("réponse qui se fige en route", () => {
  it("Cashpad : abandonnée au délai, et comptée comme une panne passagère", async () => {
    figer();
    const e = await auPlus(
      listClosures({ baseUrl: "https://www6.cashpad.net", installationId: "x", email: "a@b.test", token: "t" }, null),
    ).catch((x: unknown) => x);
    expect(e).toMatchObject({ message: expect.stringContaining("Cashpad ne répond pas") });
    expect(pannePassagere((e as { status: number | null }).status)).toBe(true);
  });

  it("Club : abandonnée au délai", async () => {
    figer();
    await expect(auPlus(liveClubReader().read({ login: "a", password: "b" }))).rejects.toThrow("ne répond pas");
  });

  it("Pennylane : lecture = panne passagère ; écriture = à vérifier avant de recommencer", async () => {
    const coupe = async () => ({
      status: 200,
      headers: { get: () => null },
      text: () => Promise.reject(new DOMException("délai", "TimeoutError")),
    });
    const e = (await pennylaneGet("t", "/me", {}, coupe).catch((x: unknown) => x)) as { status: number | null };
    expect(pannePassagere(e.status)).toBe(true);
    await expect(pennylaneWrite("t", "POST", "/x", {}, coupe)).rejects.toThrow("Vérifiez dans Pennylane");
  });
});
