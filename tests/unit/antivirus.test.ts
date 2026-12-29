import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Audit 360°, chantier 13, tour 50 : faux clamd qui parle le vrai protocole (vérifié à côté contre l'image officielle).
const VIRUS = "VIRUS-FICTIF";
let faux: Server;
let reponse: string | null = null;
let ouvertes = 0;
let ensemble = 0;
let env: Record<string, string>;
beforeAll(async () => {
  faux = createServer((s) => {
    ensemble = Math.max(ensemble, ++ouvertes);
    let recu = Buffer.alloc(0);
    s.on("data", (d) => {
      recu = Buffer.concat([recu, d]);
      const fin = recu.indexOf(0);
      if (fin < 0) return;
      if (recu.subarray(0, fin).toString() === "zVERSION") {
        ouvertes--;
        return void s.end("ClamAV 1.5.5/28210/Fri Dec 25 08:00:00 2026\0");
      }
      // Morceaux « longueur sur 4 octets, contenu », fin par une longueur nulle.
      const corps: Buffer[] = [];
      for (let i = fin + 1; i + 4 <= recu.length;) {
        const n = recu.readUInt32BE(i);
        if (!n) {
          const trouve = Buffer.concat(corps).includes(VIRUS);
          const texte = reponse ?? (trouve ? "stream: Essai.Fictif FOUND" : "stream: OK");
          return void setTimeout(() => {
            ouvertes--;
            s.end(`${texte}\0`);
          }, 5);
        }
        if (i + 4 + n > recu.length) return;
        corps.push(recu.subarray(i + 4, i + 4 + n));
        i += 4 + n;
      }
    });
  });
  await new Promise<void>((ok) => faux.listen(0, "127.0.0.1", ok));
  env = { ALTAIR_ANTIVIRUS_HOST: "127.0.0.1", ALTAIR_ANTIVIRUS_PORT: String((faux.address() as AddressInfo).port) };
});
afterAll(() => void faux.close());
beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  reponse = null;
  ensemble = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const outil = () => import("@/lib/files/antivirus");
const octets = (t: string) => new TextEncoder().encode(t);

describe("analyse d'un fichier", () => {
  it("éteint sans réglage : rien n'est appelé", async () => {
    const { analyser, etatAntivirus } = await outil();
    expect(await analyser(octets(VIRUS), {})).toBe("eteint");
    expect(await etatAntivirus(new Date(), {})).toBeNull();
  });

  it("sain, infecté, et infecté au bout d'un gros fichier envoyé en morceaux", async () => {
    const { analyser } = await outil();
    expect(await analyser(octets("menu"), env)).toBe("sain");
    expect(await analyser(octets(VIRUS), env)).toEqual({ virus: "Essai.Fictif" });
    expect(await analyser(Buffer.concat([Buffer.alloc(700_000, 65), octets(VIRUS)]), env)).toEqual({
      virus: "Essai.Fictif",
    });
  });

  it("quatre analyses à la fois au plus, toutes servies", async () => {
    const { analyser } = await outil();
    const r = await Promise.all(Array.from({ length: 15 }, (_, i) => analyser(octets(i % 2 ? VIRUS : "ok"), env)));
    expect(r.filter((x) => x === "sain")).toHaveLength(8);
    expect(ensemble).toBeLessThanOrEqual(4);
  });

  it("un fichier que l'antivirus n'arrive pas à lire n'ouvre pas la porte aux suivants", async () => {
    const { analyser } = await outil();
    reponse = "INSTREAM size limit exceeded. ERROR";
    expect(await analyser(octets("gros"), env)).toBe("indisponible");
    reponse = null;
    expect(await analyser(octets(VIRUS), env)).toEqual({ virus: "Essai.Fictif" });
  });

  it("arrêté : le fichier passe, la supervision le dit, et un nouvel essai a lieu une minute après", async () => {
    const { analyser, etatAntivirus } = await outil();
    const arrete = { ...env, ALTAIR_ANTIVIRUS_PORT: "1" };
    expect(await analyser(octets("a"), arrete)).toBe("indisponible");
    expect((await etatAntivirus(new Date(), arrete))?.detail).toContain("Ne répond pas");
    expect(await analyser(octets(VIRUS), env)).toBe("indisponible");
    const plusTard = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(plusTard);
    expect(await analyser(octets(VIRUS), env)).toEqual({ virus: "Essai.Fictif" });
  });

  it("panne avec du monde en attente : personne n'attend son tour pour rien", async () => {
    const { analyser } = await outil();
    const prises: Socket[] = [];
    const muet = createServer((s) => void prises.push(s)).listen(0, "127.0.0.1");
    await new Promise((ok) => muet.once("listening", ok));
    const e = { ...env, ALTAIR_ANTIVIRUS_PORT: String((muet.address() as AddressInfo).port) };
    const tous = Promise.all(Array.from({ length: 12 }, () => analyser(octets("a"), e)));
    await vi.waitFor(() => expect(prises).toHaveLength(4));
    for (const s of prises) s.destroy();
    expect(await tous).toEqual(Array(12).fill("indisponible"));
    expect(prises).toHaveLength(4);
    muet.close();
  });

  it("supervision : signatures trop vieilles signalées", async () => {
    const { etatAntivirus } = await outil();
    expect((await etatAntivirus(new Date("2026-12-26T08:00:00Z"), env))?.status).toBe("ok");
    expect(await etatAntivirus(new Date("2026-12-30T08:00:00Z"), env)).toMatchObject({ status: "attention" });
  });
});

describe("fichiers de formulaire", () => {
  it("infecté : le contenu n'atteint pas le reste du code", async () => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const { octetsRecus } = await import("@/lib/services/core/fichiers-recus");
    expect(new TextDecoder().decode(await octetsRecus(new Blob(["menu"])))).toBe("menu");
    const lu = new TextDecoder().decode(await octetsRecus(new Blob([`%PDF-1.4 ${VIRUS}`])));
    expect(lu).toBe("Fichier retiré par l'antivirus");
  });

  it("aucun écran ne lit un fichier reçu sans passer par là", () => {
    // Morceaux d'un gros fichier : analysés une fois réunis (upload-staging, social-video).
    const morceaux = [
      "src/app/(app)/altair-pdf/actions.ts",
      "src/app/(app)/mes-fichiers/actions.ts",
      "src/app/(app)/reseaux-sociaux/actions.ts",
    ];
    const directs = readdirSync("src/app", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => `src/app/${f}`)
      .filter((f) => {
        const code = readFileSync(f, "utf8");
        return !/^\s*["']use client["']/.test(code) && /\.(?:arrayBuffer|bytes|stream)\(\)/.test(code);
      });
    expect(directs.sort()).toEqual(morceaux);
    for (const f of morceaux) expect(readFileSync(f, "utf8").match(/\.arrayBuffer\(\)/g)).toHaveLength(1);
    for (const f of [
      "src/lib/fichiers/upload-staging.ts",
      "src/lib/services/marketing/social-video.ts",
      "src/lib/services/purchasing/price-list-inbox-traitement.ts",
    ])
      expect(readFileSync(f, "utf8"), f).toContain("await estInfecte(");
  });
});

describe("deploy/antivirus.sh (docker simulé)", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const run = (reglages: string, arg: string | null, o: { pong?: boolean; memoire?: number } = {}) => {
    dir = mkdtempSync(path.join(tmpdir(), "altair-antivirus-"));
    copyFileSync("deploy/antivirus.sh", path.join(dir, "antivirus.sh"));
    writeFileSync(path.join(dir, ".env"), reglages);
    writeFileSync(path.join(dir, "docker.log"), "");
    writeFileSync(path.join(dir, "meminfo"), `MemAvailable: ${(o.memoire ?? 9000) * 1024} kB\n`);
    const bin = path.join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(
      path.join(bin, "docker"),
      `#!/bin/sh\necho "$*" >> "${dir}/docker.log"\ncase "$*" in *--ping*) echo ${o.pong === false ? "rien" : "PONG"};; esac\n`,
    );
    chmodSync(path.join(bin, "docker"), 0o755);
    let code = 0;
    try {
      execFileSync("bash", [path.join(dir, "antivirus.sh"), ...(arg ? [arg] : [])], {
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          DOCKER_HOST: "unix:///simule",
          MEMINFO: path.join(dir, "meminfo"),
          ESSAIS: "2",
          PAUSE: "0",
        },
        stdio: "pipe",
      });
    } catch (e) {
      code = (e as { status: number }).status;
    }
    const lignes = readFileSync(path.join(dir, "docker.log"), "utf8").trim().split("\n").filter(Boolean);
    return { code, env: readFileSync(path.join(dir, ".env"), "utf8"), docker: lignes };
  };

  it("sans ALTAIR_ANTIVIRUS=on, une mise en ligne ne touche à rien", () => {
    expect(run("ALTAIR_IMAGE=x\n", null)).toEqual({ code: 0, env: "ALTAIR_IMAGE=x\n", docker: [] });
  });
  it("on : l'antivirus répond d'abord, l'application s'en sert ensuite", () => {
    const r = run("ALTAIR_MODE=shared", "on");
    expect(r.docker[0]).toMatch(/docker-compose\.shared\.yml .*--profile antivirus up -d antivirus$/);
    expect(r.docker.at(-1)).toMatch(/ up -d app$/);
    expect(r.env).toBe("ALTAIR_MODE=shared\nALTAIR_ANTIVIRUS=on\nALTAIR_ANTIVIRUS_HOST=antivirus\n");
  });
  it("on refusé : pas assez de mémoire, ou antivirus muet ; l'application reste comme avant", () => {
    expect(run("A=1\n", "on", { memoire: 2000 })).toEqual({ code: 1, env: "A=1\n", docker: [] });
    const r = run("A=1\n", "on", { pong: false });
    expect([r.code, r.env]).toEqual([1, "A=1\n"]);
    expect(r.docker.some((l) => l.endsWith("up -d app"))).toBe(false);
    expect(r.docker.at(-1)).toMatch(/rm -sf antivirus$/);
  });
  it("off : retour arrière", () => {
    const r = run("ALTAIR_ANTIVIRUS=on\nALTAIR_ANTIVIRUS_HOST=antivirus\n", "off");
    expect(r.env).toBe("ALTAIR_ANTIVIRUS=off\n");
    expect(r.docker[0]).toMatch(/ up -d app$/);
  });
  it("copié sur le serveur, jamais allumé par une mise en ligne, aucun port publié", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci.match(/antivirus\.sh/g)).toHaveLength(2);
    expect(ci + readFileSync("deploy/deploy.sh", "utf8")).not.toMatch(/antivirus\.sh on|ALTAIR_ANTIVIRUS=on"/);
    const compose = readFileSync("deploy/docker-compose.prod.yml", "utf8");
    const service = compose.slice(compose.indexOf("\n  antivirus:"), compose.indexOf("\n  caddy:"));
    expect(service).toContain("profiles: [antivirus]");
    expect(service).toMatch(/image: clamav\/clamav:stable@sha256:[0-9a-f]{64}/);
    expect(service).not.toContain("ports:");
  });
});
