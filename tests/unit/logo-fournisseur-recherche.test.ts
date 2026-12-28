import { describe, expect, it } from "vitest";
import {
  fetchSiteLogo,
  iconCandidates,
  publicAddresses,
  siteDomainFromEmails,
  type Fetcher,
} from "@/lib/purchasing/supplier-logo-fetch";

/** Recherche du logo sur le site du fournisseur : aucun appel réel, adresses et sites fictifs. */
describe("adresses que le serveur a le droit de joindre", () => {
  const ok = async (...ips: string[]) => (await publicAddresses("site.example", async () => ips)).length > 0;
  it.each([
    ["0.0.0.1", false],
    ["9.255.255.255", true],
    ["10.0.0.1", false],
    ["11.0.0.1", true],
    ["100.63.255.255", true],
    ["100.64.0.0", false],
    ["100.127.255.255", false],
    ["100.128.0.0", true],
    ["127.0.0.1", false],
    ["169.254.169.254", false],
    ["172.15.255.255", true],
    ["172.16.0.1", false],
    ["172.31.255.255", false],
    ["172.32.0.1", true],
    ["192.0.0.8", false],
    ["192.168.1.1", false],
    ["192.169.1.1", true],
    ["198.17.0.1", true],
    ["198.18.0.1", false],
    ["198.19.0.1", false],
    ["223.255.255.255", true],
    ["224.0.0.1", false],
    ["240.0.0.1", false],
    ["255.255.255.255", false],
    ["2a00:1450::1", true],
    ["3fff::1", true],
    ["::1", false],
    ["fe80::1", false],
    ["fd00::1", false],
    ["::ffff:10.0.0.1", false],
    ["2002:0a00:0001::1", false],
    ["2001:0:1::1", false],
    ["2001:db8::1", false],
    ["pas une adresse", false],
  ])("%s : %s", async (ip, attendu) => {
    expect(await ok(ip)).toBe(attendu);
  });
  it("une seule adresse interne parmi plusieurs suffit à refuser ; noms internes et réponse vide aussi", async () => {
    expect(await ok("93.184.216.34", "10.0.0.1")).toBe(false);
    expect(await ok()).toBe(false);
    const publique = async () => ["93.184.216.34"];
    for (const h of ["", "localhost", "imprimante.local", "base.internal", "93.184.216.34"])
      expect(await publicAddresses(h, publique), h).toEqual([]);
    expect(
      await publicAddresses("site.example", async () => {
        throw new Error("ENOTFOUND");
      }),
    ).toEqual([]);
  });
});

describe("choix du site et de l'image", () => {
  it("le domaine le plus fréquent, sans préfixe d'envoi ni messagerie grand public", () => {
    expect(siteDomainFromEmails(["a@cave.example", "b@halles.example", "Commandes@commande.halles.example "])).toBe(
      "halles.example",
    );
    expect(siteDomainFromEmails(["x@gmail.com", "y@orange.fr", "sans-arobase", "z@localhost"])).toBeNull();
  });
  it("de la plus grande à la plus petite, l'icône d'application d'abord, sans doublon ni adresse illisible", () => {
    const html = `
      <link rel="stylesheet" href="/style.png">
      <link rel="icon" sizes="32x32" href="/32.png">
      <link rel="icon" sizes="192x192" href="/192.png?a=1&amp;b=2">
      <link rel="icon" sizes="32x32" href="/32.png">
      <link rel="icon" type="image/svg+xml" href="/vecteur">
      <link rel="icon" href="https://[illisible">
      <link rel="apple-touch-icon" href="/appli.png">
      <meta name="twitter:image" content="/partage.png">
      <meta name="description" content="/texte.png">`;
    expect(iconCandidates(html, "https://halles.example/accueil/")).toEqual([
      "https://halles.example/appli.png",
      "https://halles.example/192.png?a=1&b=2",
      "https://halles.example/32.png",
      "https://halles.example/partage.png",
    ]);
  });
});

describe("recherche sur le site", () => {
  const image = new Uint8Array(200).fill(7);
  /** Site fictif : adresse → réponse ; tout le reste est introuvable. */
  const site = (pages: Record<string, () => Response>) => {
    const vus: string[] = [];
    const fetcher: Fetcher = async (url) => {
      vus.push(url);
      return pages[url]?.() ?? new Response(null, { status: 404 });
    };
    return { vus, fetcher };
  };
  const chercher = (fetcher: Fetcher, o: { hostOk?: (h: string) => Promise<boolean>; maxBytes?: number } = {}) =>
    fetchSiteLogo("halles.example", { fetcher, hostOk: async () => true, maxBytes: 1000, accept: () => true, ...o });
  const page = (html: string) => () => new Response(html, { headers: { "content-type": "text/html" } });
  const png =
    (n = 200) =>
    () =>
      new Response(new Uint8Array(n).fill(7));
  const vers = (loc: string) => () => new Response(null, { status: 302, headers: { location: loc } });

  it("lit l'icône déclarée, et s'arrête dès qu'elle convient", async () => {
    const s = site({
      "https://www.halles.example/": page('<link rel="icon" sizes="64x64" href="/logo.png">'),
      "https://www.halles.example/logo.png": png(),
    });
    expect(await chercher(s.fetcher)).toEqual(image);
    expect(s.vus).toEqual(["https://www.halles.example/", "https://www.halles.example/logo.png"]);
  });

  it("page d'accueil muette : les adresses habituelles, puis le site sans « www »", async () => {
    const s = site({ "https://halles.example/favicon.png": png() });
    expect(await chercher(s.fetcher)).toEqual(image);
    expect(s.vus).toContain("https://www.halles.example/apple-touch-icon.png");
    expect(s.vus.at(-1)).toBe("https://halles.example/favicon.png");
  });

  it("trois redirections suivies, pas quatre", async () => {
    const chaine = (n: number) => {
      const pages: Record<string, () => Response> = {};
      for (let i = 0; i < n; i++)
        pages[i ? `https://cdn.example/${i}` : "https://www.halles.example/favicon.png"] = vers(
          `https://cdn.example/${i + 1}`,
        );
      pages[`https://cdn.example/${n}`] = png();
      return site(pages);
    };
    expect(await chercher(chaine(3).fetcher)).toEqual(image);
    expect(await chercher(chaine(4).fetcher)).toBeNull();
  });

  it("une redirection vers une adresse interne ou non chiffrée n'est jamais suivie", async () => {
    for (const loc of ["https://interne.example/x.png", "http://cdn.example/x.png"]) {
      const s = site({ "https://www.halles.example/favicon.png": vers(loc), [loc]: png() });
      expect(await chercher(s.fetcher, { hostOk: async (h) => h !== "interne.example" })).toBeNull();
      expect(s.vus).not.toContain(loc);
    }
  });

  it("image trop petite, trop lourde (annoncée ou non) ou refusée : pas de logo", async () => {
    const avec = (r: () => Response) => site({ "https://www.halles.example/favicon.png": r }).fetcher;
    expect(await chercher(avec(png(199)))).toBeNull();
    expect((await chercher(avec(png(1000))))?.length).toBe(1000);
    expect(await chercher(avec(png(1001)))).toBeNull();
    expect(
      await chercher(avec(() => new Response(new Uint8Array(300), { headers: { "content-length": "1001" } }))),
    ).toBeNull();
    expect(
      await fetchSiteLogo("halles.example", {
        fetcher: avec(png()),
        hostOk: async () => true,
        maxBytes: 1000,
        accept: () => false,
      }),
    ).toBeNull();
  });

  it("site injoignable : aucun logo, sans erreur", async () => {
    expect(
      await chercher(async () => {
        throw new Error("ETIMEDOUT");
      }),
    ).toBeNull();
  });
});
