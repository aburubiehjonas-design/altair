import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { arreterRelais, demarrerRelais, prevenirCopies } from "@/lib/cache/relais-serveurs";
import { cacheOubliable, oublierPartout } from "@/lib/cache/oubli-partage";

/**
 * Audit 360° (K-899) : plusieurs serveurs sur la même base. Un second serveur est joué par une connexion à part, qui écoute
 * et prévient comme le ferait un autre ALTAIR.
 */
const URL_BASE = () => process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const ecoutes = (c: Client) =>
  c.query<{ pid: number }>(
    "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND query = 'LISTEN altair_relais' AND pid <> pg_backend_pid()",
  );

describe("messages entre serveurs", () => {
  let autre: Client;
  const recus: { de: string; message: unknown }[] = [];
  const oubli = vi.fn();

  beforeAll(async () => {
    autre = new Client({ connectionString: URL_BASE() });
    await autre.connect();
    autre.on("notification", (n) => {
      if (n.payload?.startsWith("{")) recus.push(JSON.parse(n.payload) as { de: string; message: unknown });
    });
    cacheOubliable("essai-serveurs", oubli);
  });
  afterAll(async () => {
    await arreterRelais();
    vi.unstubAllEnvs();
    await autre.end();
  });

  it("sans le réglage : aucune connexion de plus, aucun message", async () => {
    await demarrerRelais();
    expect((await ecoutes(autre)).rowCount).toBe(0);
    await autre.query("LISTEN altair_relais");
    prevenirCopies({ altairOubli: { cache: "essai-serveurs", cle: "a" } });
    await new Promise((r) => setTimeout(r, 200));
    await autre.query("SELECT 1");
    expect(recus).toEqual([]);
  });

  it("un cache vidé ici l'est là-bas, et l'inverse ; son propre message n'est pas rejoué", async () => {
    vi.stubEnv("ALTAIR_PLUSIEURS_SERVEURS", "on");
    await demarrerRelais();
    oublierPartout("essai-serveurs", "tomate");
    await vi.waitFor(() =>
      expect(recus.map((r) => r.message)).toEqual([{ altairOubli: { cache: "essai-serveurs", cle: "tomate" } }]),
    );
    await autre.query("SELECT pg_notify('altair_relais', $1)", [
      JSON.stringify({ de: "autre", message: { altairOubli: { cache: "essai-serveurs", cle: "citron" } } }),
    ]);
    await vi.waitFor(() => expect(oubli).toHaveBeenCalledWith("citron"));
    expect(oubli.mock.calls).toEqual([["tomate"], ["citron"]]);
  });

  it("écoute coupée : elle reprend seule et tout est oublié, des messages ont pu se perdre", async () => {
    oubli.mockClear();
    for (const { pid } of (await ecoutes(autre)).rows) await autre.query("SELECT pg_terminate_backend($1)", [pid]);
    await vi.waitFor(() => expect(oubli).toHaveBeenCalledWith(null), { timeout: 12_000, interval: 200 });
    expect((await ecoutes(autre)).rowCount).toBe(1);
  }, 15_000);

  it("message illisible : ignoré", async () => {
    await autre.query("SELECT pg_notify('altair_relais', 'pas du JSON')");
    await new Promise((r) => setTimeout(r, 200));
    expect((await ecoutes(autre)).rowCount).toBe(1);
  });
});
