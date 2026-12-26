import { afterEach, expect, it, vi } from "vitest";

const adresses = vi.hoisted(() => ({ value: "10.0.0.5" }));
vi.mock("node:dns/promises", async (original) => {
  const lookup = async () => [{ address: adresses.value, family: 4 }];
  return { ...(await original<typeof import("node:dns/promises")>()), lookup, default: { lookup } };
});
import { defaultFileFetcher } from "@/lib/services/finance/pennylane-synchro";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("la pièce d'une facture n'est lue que sur un serveur public (C13-157)", async () => {
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "");
  const appels = vi.fn(async () => new Response("%PDF-1.7", { headers: { "content-type": "application/pdf" } }));
  vi.stubGlobal("fetch", appels);
  expect(await defaultFileFetcher()("https://pieces.exemple.fr/f.pdf")).toBeNull();
  expect(appels).not.toHaveBeenCalled();
  adresses.value = "93.184.216.34";
  expect(await defaultFileFetcher()("https://pieces.exemple.fr/f.pdf")).not.toBeNull();
  expect(appels).toHaveBeenCalledOnce();
});
