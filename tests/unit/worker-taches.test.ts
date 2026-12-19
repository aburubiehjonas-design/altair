/**
 * Tâches planifiées dans un conteneur à part (audit d'architecture ARC-25, v0.623) : interrupteur ALTAIR_WORKER,
 * service « worker » du fichier compose et script deploy/worker.sh (docker simulé : rien n'est lancé).
 */
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { schedulerPlacement } from "@/lib/scheduler-placement";

describe("où tourne le planificateur", () => {
  it("dans l'application par défaut, comme avant", () => {
    expect(schedulerPlacement({ NODE_ENV: "production" })).toBe("ici");
    expect(schedulerPlacement({ NODE_ENV: "production", ALTAIR_SCHEDULER: "on" })).toBe("ici");
  });
  it("dans le worker quand ALTAIR_WORKER=on coupe celui de l'application", () => {
    expect(schedulerPlacement({ NODE_ENV: "production", ALTAIR_SCHEDULER: "off", ALTAIR_WORKER: "on" })).toBe("worker");
    // Le conteneur worker garde son planificateur.
    expect(schedulerPlacement({ NODE_ENV: "production", ALTAIR_SCHEDULER: "on", ALTAIR_WORKER: "on" })).toBe("ici");
  });
  it("coupé en développement, en test et par l'interrupteur du RUNBOOK", () => {
    expect(schedulerPlacement({ NODE_ENV: "development" })).toBe("coupe");
    expect(schedulerPlacement({})).toBe("coupe");
    expect(schedulerPlacement({ NODE_ENV: "production", ALTAIR_SCHEDULER: "off" })).toBe("coupe");
    expect(schedulerPlacement({ NODE_ENV: "production", ALTAIR_SCHEDULER: "off", ALTAIR_WORKER: "off" })).toBe("coupe");
  });
});

describe("service worker du fichier compose", () => {
  const compose = readFileSync("deploy/docker-compose.prod.yml", "utf8");
  const worker = compose.slice(compose.indexOf("\n  worker:"), compose.indexOf("\n  caddy:"));
  it("même image et mêmes variables que l'application, démarré seulement sur demande", () => {
    expect(worker).toContain("image: ${ALTAIR_IMAGE:?");
    expect(worker).toContain("<<: *app-environment");
    expect(worker).toContain("profiles: [worker]");
    expect(worker).toContain('ALTAIR_APP_WORKERS: "1"');
    expect(worker).toMatch(/mem_limit: \$\{ALTAIR_WORKER_MEM:-\d+m\}/);
  });
  it("aucun port publié (y compris en mode partagé)", () => {
    expect(worker).not.toContain("ports:");
    expect(readFileSync("deploy/docker-compose.shared.yml", "utf8")).not.toMatch(/\n {2}worker:/);
  });
  it("l'application ne coupe son planificateur que si worker.sh l'a écrit dans .env", () => {
    expect(compose).toContain("ALTAIR_SCHEDULER: ${ALTAIR_APP_SCHEDULER:-${ALTAIR_SCHEDULER:-on}}");
  });
  it("le déploiement copie worker.sh et le lance après une mise en ligne réussie", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toContain("deploy/worker.sh");
    expect(ci).toContain("/opt/altair/worker.sh");
    expect(readFileSync("deploy/deploy.sh", "utf8")).toContain("./worker.sh");
  });
});

describe("deploy/worker.sh (docker simulé)", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const run = (env: string, arg?: string) => {
    dir = mkdtempSync(path.join(tmpdir(), "altair-worker-"));
    copyFileSync("deploy/worker.sh", path.join(dir, "worker.sh"));
    chmodSync(path.join(dir, "worker.sh"), 0o755);
    writeFileSync(path.join(dir, ".env"), env);
    const bin = path.join(dir, "bin");
    execFileSync("mkdir", [bin]);
    writeFileSync(path.join(bin, "docker"), `#!/bin/sh\necho "$*" >> "${dir}/docker.log"\n`);
    chmodSync(path.join(bin, "docker"), 0o755);
    execFileSync(path.join(dir, "worker.sh"), arg ? [arg] : [], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DOCKER_HOST: "unix:///simule" },
      stdio: "pipe",
    });
    return {
      env: readFileSync(path.join(dir, ".env"), "utf8"),
      docker: readFileSync(path.join(dir, "docker.log"), "utf8").trim().split("\n"),
    };
  };

  it("on : worker d'abord, puis l'application sans planificateur", () => {
    const r = run("ALTAIR_IMAGE=x\n", "on");
    expect(r.env).toContain("ALTAIR_WORKER=on");
    expect(r.env).toContain("ALTAIR_APP_SCHEDULER=off");
    expect(r.docker[0]).toMatch(/--profile worker up -d worker$/);
    expect(r.docker[1]).toMatch(/ up -d app$/);
  });
  it("off : l'application reprend le planificateur, puis le worker s'arrête", () => {
    const r = run("ALTAIR_IMAGE=x\nALTAIR_WORKER=on\nALTAIR_APP_SCHEDULER=off\n", "off");
    expect(r.env).toContain("ALTAIR_WORKER=off");
    expect(r.env).not.toContain("ALTAIR_APP_SCHEDULER");
    expect(r.docker[0]).toMatch(/ up -d app$/);
    expect(r.docker[1]).toMatch(/--profile worker rm -sf worker$/);
  });
  it("sans ALTAIR_WORKER : rien ne change, pas de worker", () => {
    const r = run("ALTAIR_IMAGE=x\n");
    expect(r.env).not.toContain("ALTAIR_APP_SCHEDULER");
    expect(r.docker.some((l) => l.includes("up -d worker"))).toBe(false);
  });
  it("mode partagé : le fichier du VPS partagé est ajouté", () => {
    const r = run("ALTAIR_MODE=shared\n", "on");
    expect(r.docker[0]).toContain("-f docker-compose.shared.yml");
  });
});
