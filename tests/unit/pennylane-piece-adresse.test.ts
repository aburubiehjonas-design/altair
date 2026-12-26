import {
  createServer,
  request as requeteHttp,
  type IncomingMessage,
  type RequestOptions,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

/** Réponses successives du DNS (la dernière se répète), et adresses réellement jointes, avec leur nom d'hôte. */
const reseau = vi.hoisted(() => ({ dns: [] as string[], joints: [] as string[], port: 0 }));
vi.mock("node:dns/promises", async (original) => {
  const lookup = async () => [
    {
      address: reseau.dns.length > 1 ? reseau.dns.shift()! : reseau.dns[0]!,
      family: reseau.dns[0]!.includes(":") ? 6 : 4,
    },
  ];
  return { ...(await original<typeof import("node:dns/promises")>()), lookup, default: { lookup } };
});
// Connexion chiffrée remplacée par un serveur local : l'adresse que le code allait joindre est notée.
vi.mock("node:https", async (original) => {
  const request = (o: RequestOptions, suite: (r: IncomingMessage) => void) => {
    (o.lookup as unknown as (h: string, o: object, cb: (e: unknown, a: string) => void) => void)(
      String(o.host),
      {},
      (_e, adresse) => reseau.joints.push(`${o.host} ${adresse}`),
    );
    const { path, headers, signal } = o;
    return requeteHttp({ host: "127.0.0.1", port: reseau.port, path, headers, signal }, suite);
  };
  return { ...(await original<typeof import("node:https")>()), request, default: { request } };
});
import { publicAddresses } from "@/lib/purchasing/supplier-logo-fetch";
import { defaultFileFetcher } from "@/lib/services/finance/pennylane-synchro";
import { INVOICE_FILE_MAX_BYTES } from "@/lib/pennylane/invoice-file";

const PUBLIQUE = "93.184.216.34";
let serveur: Server;
beforeAll(async () => {
  serveur = createServer((req, res) => {
    if (req.url === "/ailleurs")
      return void res.writeHead(302, { location: "https://stockage.exemple.fr/f.pdf" }).end();
    if (req.url === "/interne") return void res.writeHead(302, { location: "https://10.0.0.5/f.pdf" }).end();
    if (req.url === "/boucle") return void res.writeHead(302, { location: "/boucle" }).end();
    if (req.url === "/enorme") {
      res.write(Buffer.alloc(INVOICE_FILE_MAX_BYTES));
      return void res.end("trop");
    }
    res.end("%PDF-1.7");
  });
  await new Promise<void>((ok) => serveur.listen(0, "127.0.0.1", ok));
  reseau.port = (serveur.address() as AddressInfo).port;
});
afterAll(() => {
  serveur.closeAllConnections();
  serveur.close();
});
beforeEach(() => {
  reseau.dns = [PUBLIQUE];
  reseau.joints = [];
  vi.stubEnv("ALTAIR_PENNYLANE_TRANSPORT", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("fetch choisit lui-même l'adresse"))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const lire = (chemin: string) => defaultFileFetcher()(`https://pieces.exemple.fr${chemin}`);
const texte = (b: Uint8Array | null) => b && new TextDecoder().decode(b);

it("la pièce d'une facture n'est lue que sur un serveur public (C13-157)", async () => {
  reseau.dns = ["10.0.0.5"];
  expect(await lire("/f.pdf")).toBeNull();
  expect(reseau.joints).toEqual([]);
  reseau.dns = [PUBLIQUE];
  expect(texte(await lire("/f.pdf"))).toBe("%PDF-1.7");
  expect(reseau.joints).toEqual([`pieces.exemple.fr ${PUBLIQUE}`]);
});

it("un nom qui change d'adresse après le contrôle ne mène pas au réseau du serveur (C13-194)", async () => {
  reseau.dns = [PUBLIQUE, "10.0.0.5"];
  await expect(lire("/f.pdf")).rejects.toThrow("adresse refusée");
  expect(reseau.joints).toEqual([]);
});

it("suit une redirection vers un stockage public, jamais vers une adresse interne ni sans fin", async () => {
  expect(texte(await lire("/ailleurs"))).toBe("%PDF-1.7");
  expect(reseau.joints).toEqual([`pieces.exemple.fr ${PUBLIQUE}`, `stockage.exemple.fr ${PUBLIQUE}`]);
  expect(await lire("/interne")).toBeNull();
  expect(await lire("/boucle")).toBeNull();
});

it("arrête une pièce trop lourde", async () => {
  expect(await lire("/enorme")).toBeNull();
});

it("reconnaît les adresses internes déguisées, en IPv4 comme en IPv6", async () => {
  const lues = async (a: string) => (await publicAddresses("x.exemple.fr", async () => [a])).length;
  for (const a of [
    "192.0.0.8",
    "198.18.0.1",
    "169.254.169.254",
    "::1",
    "::7f00:1",
    "::ffff:10.0.0.5",
    "64:ff9b::a00:5",
    "2002:a00:5::1",
    "2001:0:53aa::1",
    "2001:db8::1",
    "fd00::1",
    "fe80::1",
    "fec0::1",
    "ff02::1",
  ])
    expect([a, await lues(a)]).toEqual([a, 0]);
  for (const a of [PUBLIQUE, "192.0.78.24", "198.20.0.1", "2a00:1450:4007:80f::200e", "2001:41d0:1:1b00::1"])
    expect([a, await lues(a)]).toEqual([a, 1]);
});
