import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolClient } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { suivreEmprunt, type Travail } from "@/lib/db/travail-demande";

const { chacunSesPages } = createRequire(import.meta.url)("../../scripts/cluster-server.cjs") as {
  chacunSesPages: (http: unknown, regles?: unknown) => void;
};

/**
 * C13-240 : une seule personne qui ouvre beaucoup de pages lourdes à la fois ne prend pas le serveur à tous les autres.
 * Le faux serveur garde chaque demande ouverte tant que l'essai ne la termine pas.
 */
const REGLES = {
  places: { lecture: 2, envoi: 2 },
  attente: 3,
  abandon: { calme: 25, auPlus: 60_000 },
};
const suivi = () => (globalThis as unknown as { altairDemande: AsyncLocalStorage<Travail> }).altairDemande;
const restaurant = new AsyncLocalStorage<string>();
let serveur: http.Server | undefined;
afterEach(() => {
  serveur?.closeAllConnections();
  serveur?.close();
});

async function ouvrir(ensemble?: { places: number; attente: number; immobile: number }) {
  class Serveur extends http.Server {}
  chacunSesPages({ Server: Serveur }, { ...REGLES, ensemble });
  const enCalcul = new Map<string, http.ServerResponse>();
  const travaux = new Map<string, Travail>();
  const contextes = new Map<string, string | undefined>();
  const s = new Serveur((req, res) => {
    enCalcul.set(req.url!, res);
    contextes.set(req.url!, restaurant.getStore());
    const travail = suivi().getStore();
    if (travail) travaux.set(req.url!, travail);
  });
  serveur = s;
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  const demander = (
    path: string,
    { qui, method = "GET", entetes = {} }: { qui?: string; method?: string; entetes?: Record<string, string> } = {},
  ) => {
    const headers = { ...entetes, ...(qui ? { cookie: `autre=1; __Host-altair_session=${qui}` } : {}) };
    const req = http.request({ port, host: "127.0.0.1", path, method, headers, agent: false });
    let recu = "";
    const texte = new Promise<string>((r) => {
      req.on("response", (res) =>
        res
          .setEncoding("utf8")
          .on("data", (d) => (recu += d))
          .on("end", () => r(recu)),
      );
    });
    const code = new Promise<number | string>((r) => {
      req.on("response", (res) => r(res.statusCode!));
      req.on("error", () => r("fermée"));
    });
    req.end();
    return { code, texte, fermer: () => req.destroy() };
  };
  const calculees = (...urls: string[]) => vi.waitFor(() => expect([...enCalcul.keys()]).toEqual(urls));
  /** Une demande sans connexion passe toujours : quand elle arrive, celles envoyées avant ont été vues par le serveur. */
  let n = 0;
  const toutVu = async () => {
    const url = `/repere-${++n}`;
    void demander(url);
    await vi.waitFor(() => expect(enCalcul.has(url)).toBe(true));
    enCalcul.get(url)!.end();
    enCalcul.delete(url);
  };
  return { demander, enCalcul, calculees, toutVu, travaux, contextes };
}

describe("Chacun ses pages", () => {
  it("fait attendre la troisième page d'une personne, jamais celle d'une autre, et la sert dès qu'une place se libère", async () => {
    const { demander, enCalcul, calculees, toutVu } = await ouvrir();
    demander("/a1", { qui: "a" });
    demander("/a2", { qui: "a" });
    await calculees("/a1", "/a2");
    const a3 = demander("/a3", { qui: "a" });
    await toutVu();
    demander("/b1", { qui: "b" });
    await calculees("/a1", "/a2", "/b1");
    enCalcul.get("/a1")!.end();
    await calculees("/a1", "/a2", "/b1", "/a3");
    enCalcul.get("/a3")!.end();
    expect(await a3.code).toBe(200);
  });

  it("n'arrête jamais l'envoi d'un formulaire derrière des pages, ni la page qu'il relit", async () => {
    const { demander, calculees } = await ouvrir();
    demander("/a1", { qui: "a" });
    demander("/a2", { qui: "a" });
    await calculees("/a1", "/a2");
    demander("/geste", { qui: "a", method: "POST", entetes: { "next-action": "00" } });
    await calculees("/a1", "/a2", "/geste");
    demander("/formulaire", {
      qui: "a",
      method: "POST",
      entetes: { "content-type": "multipart/form-data; boundary=x" },
    });
    await calculees("/a1", "/a2", "/geste", "/formulaire");
  });

  it("compte comme une page un envoi qui n'est pas un geste d'ALTAIR (C13-241)", async () => {
    const { demander, calculees, toutVu } = await ouvrir();
    demander("/a1", { qui: "a" });
    demander("/a2", { qui: "a", method: "POST" });
    await calculees("/a1", "/a2");
    demander("/a3", { qui: "a", method: "POST" });
    await toutVu();
    demander("/b1", { qui: "b" });
    await calculees("/a1", "/a2", "/b1");
  });

  it("sert la page demandée avant celles que le navigateur prépare", async () => {
    const { demander, enCalcul, calculees, toutVu } = await ouvrir();
    demander("/a1", { qui: "a" });
    demander("/a2", { qui: "a" });
    await calculees("/a1", "/a2");
    demander("/preparee", { qui: "a", entetes: { "next-router-prefetch": "1" } });
    await toutVu();
    demander("/voulue", { qui: "a" });
    await toutVu();
    enCalcul.get("/a1")!.end();
    await calculees("/a1", "/a2", "/voulue");
    enCalcul.get("/a2")!.end();
    await calculees("/a1", "/a2", "/voulue", "/preparee");
  });

  it("refuse poliment au-delà de la file, et oublie une page fermée avant son tour", async () => {
    const { demander, enCalcul, calculees, toutVu } = await ouvrir();
    demander("/a1", { qui: "a" });
    demander("/a2", { qui: "a" });
    await calculees("/a1", "/a2");
    const fermee = demander("/a3", { qui: "a" });
    demander("/a4", { qui: "a" });
    demander("/a5", { qui: "a" });
    await toutVu();
    expect(await demander("/a6", { qui: "a" }).code).toBe(429);
    fermee.fermer();
    await fermee.code;
    await toutVu();
    enCalcul.get("/a1")!.end();
    enCalcul.get("/a2")!.end();
    await vi.waitFor(() => expect(enCalcul.size).toBe(4));
    expect([...enCalcul.keys()].sort()).toEqual(["/a1", "/a2", "/a4", "/a5"]);
  });

  it("garde la place d'une page abandonnée tant que la base travaille pour elle, sans gêner les autres", async () => {
    const { demander, enCalcul, calculees, toutVu, travaux } = await ouvrir();
    const a1 = demander("/a1", { qui: "a" });
    demander("/a2", { qui: "a" });
    await calculees("/a1", "/a2");
    travaux.get("/a1")!.enCours++;
    a1.fermer();
    await a1.code;
    await vi.waitFor(() => expect(enCalcul.get("/a1")!.destroyed).toBe(true));
    demander("/a3", { qui: "a" });
    await toutVu();
    await new Promise((r) => setTimeout(r, 100));
    demander("/b1", { qui: "b" });
    await calculees("/a1", "/a2", "/b1");
    travaux.get("/a1")!.enCours--;
    await calculees("/a1", "/a2", "/b1", "/a3");
  });

  it("sert une page qui a attendu dans son propre contexte, jamais dans celui de la page qui lui cède la place", async () => {
    const { demander, enCalcul, calculees, toutVu, contextes } = await ouvrir();
    demander("/a1", { qui: "a" });
    demander("/a2", { qui: "a" });
    await calculees("/a1", "/a2");
    demander("/a3", { qui: "a" });
    await toutVu();
    restaurant.run("restaurant de a1", () => enCalcul.get("/a1")!.end());
    await calculees("/a1", "/a2", "/a3");
    expect(contextes.get("/a3")).toBeUndefined();
  });
});

describe("Les saisies d'abord quand le serveur est saturé (C12-333)", () => {
  const PLEIN = { places: 2, attente: 2, immobile: 60_000 };

  it("fait attendre les pages au-delà des places communes, mais jamais un envoi de formulaire", async () => {
    const { demander, enCalcul, calculees, toutVu } = await ouvrir(PLEIN);
    demander("/a", { qui: "a" });
    demander("/b", { qui: "b" });
    await calculees("/a", "/b");
    const c = demander("/c", { qui: "c" });
    await toutVu();
    demander("/geste", { qui: "d", method: "POST", entetes: { "next-action": "00" } });
    await calculees("/a", "/b", "/geste");
    enCalcul.get("/geste")!.end();
    await toutVu();
    expect(enCalcul.has("/c")).toBe(false);
    enCalcul.get("/a")!.end();
    await calculees("/a", "/b", "/geste", "/c");
    enCalcul.get("/c")!.end();
    expect(await c.code).toBe(200);
  });

  it("sert les pages voulues avant celles préparées par le navigateur, chacune dans son contexte", async () => {
    const { demander, enCalcul, calculees, toutVu, contextes } = await ouvrir(PLEIN);
    demander("/a", { qui: "a" });
    demander("/b", { qui: "b" });
    await calculees("/a", "/b");
    demander("/preparee", { qui: "c", entetes: { "next-router-prefetch": "1" } });
    await toutVu();
    demander("/voulue", { qui: "d" });
    await toutVu();
    restaurant.run("restaurant de a", () => enCalcul.get("/a")!.end());
    await calculees("/a", "/b", "/voulue");
    expect(contextes.get("/voulue")).toBeUndefined();
    enCalcul.get("/b")!.end();
    await calculees("/a", "/b", "/voulue", "/preparee");
  });

  it("oublie une page fermée pendant l'attente et refuse clairement quand la file est pleine", async () => {
    const { demander, enCalcul, calculees, toutVu } = await ouvrir(PLEIN);
    demander("/a", { qui: "a" });
    demander("/b", { qui: "b" });
    await calculees("/a", "/b");
    const fermee = demander("/c", { qui: "c" });
    demander("/d", { qui: "d" });
    await toutVu();
    const refusee = demander("/e", { qui: "e" });
    expect(await refusee.code).toBe(503);
    expect(await refusee.texte).toBe("ALTAIR reçoit trop de demandes en ce moment. Réessayez dans quelques secondes.");
    const ecran = demander("/e", { qui: "e", entetes: { accept: "text/html,*/*" } });
    expect(await ecran.code).toBe(503);
    expect(await ecran.texte).toMatch(/lang="fr".*refresh" content="10".*trop de demandes en ce moment/);
    fermee.fermer();
    await fermee.code;
    await toutVu();
    demander("/f", { qui: "f" });
    await toutVu();
    for (const url of ["/a", "/b"]) enCalcul.get(url)!.end();
    await calculees("/a", "/b", "/d", "/f");
    for (const url of ["/d", "/f"]) enCalcul.get(url)!.end();
    // Toutes les places sont rendues, et la personne dont la page a été fermée ou refusée peut revenir.
    demander("/c2", { qui: "c" });
    demander("/e2", { qui: "e" });
    await calculees("/a", "/b", "/d", "/f", "/c2", "/e2");
  });

  it("ne se bloque pas quand plus rien n'avance : une page de plus est servie", async () => {
    const { demander, calculees } = await ouvrir({ ...PLEIN, attente: 10, immobile: 40 });
    demander("/a", { qui: "a" });
    demander("/b", { qui: "b" });
    await calculees("/a", "/b");
    demander("/c", { qui: "c" });
    await calculees("/a", "/b", "/c");
    demander("/d", { qui: "d" });
    await calculees("/a", "/b", "/c", "/d");
  });
});

describe("Connexions à la base comptées pour la demande en cours", () => {
  const faux = () => ({ release: vi.fn() }) as unknown as PoolClient & { release: ReturnType<typeof vi.fn> };

  it("compte de la demande de connexion à sa remise, une seule fois, et rend l'erreur au pilote", () => {
    const travail: Travail = { enCours: 0, dernier: 0 };
    chacunSesPages({ Server: class extends http.Server {} }, REGLES);
    const rendre = suivi().run(travail, () => suivreEmprunt());
    expect(travail.enCours).toBe(1);
    const client = faux();
    const remise = client.release;
    rendre(client);
    const erreur = new Error("coupée");
    client.release(erreur);
    client.release();
    expect(travail.enCours).toBe(0);
    expect(travail.dernier).toBeGreaterThan(0);
    expect(remise.mock.calls).toEqual([[erreur], []]);
  });

  it("ne compte plus un emprunt qui échoue, et ne touche à rien hors d'une demande", () => {
    const travail: Travail = { enCours: 0, dernier: 0 };
    suivi().run(travail, () => suivreEmprunt())();
    expect(travail.enCours).toBe(0);
    const client = faux();
    const remise = client.release;
    suivreEmprunt()(client);
    expect(client.release).toBe(remise);
  });
});
