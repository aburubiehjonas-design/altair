import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKUP_KEEP_DAYS } from "@/lib/privacy/retention";
import { describe, expect, it } from "vitest";
import { poolLimits } from "@/lib/db/pool";

// TEC-003 : les interrupteurs du RUNBOOK atteignent le processus ; TEC-004 : délais de requête et réglages de la base.
const compose = readFileSync("deploy/docker-compose.prod.yml", "utf8");
const appBlock = compose.slice(compose.indexOf("\n  app:"), compose.indexOf("\n  caddy:"));
const dbBlock = compose.slice(compose.indexOf("\n  db:"), compose.indexOf("\n  migrate:"));

// Audit du 23/12/2026 : sauvegarde restaurée pour de vrai sur un serveur PostgreSQL vierge.
describe("reprise après sinistre", () => {
  const restore = readFileSync("deploy/restore.sh", "utf8");
  it("le rôle d'isolation est créé avant la restauration, qui s'arrête à la première erreur", () => {
    expect(restore.indexOf("CREATE ROLE altair_tenant")).toBeGreaterThan(0);
    expect(restore.indexOf("CREATE ROLE altair_tenant")).toBeLessThan(restore.indexOf("pg_restore --no-owner"));
    expect(restore).toContain("--exit-on-error --single-transaction");
  });
  it("le script part sur le serveur et le RUNBOOK l'utilise", () => {
    expect(readFileSync(".github/workflows/ci.yml", "utf8")).toContain("deploy/restore.sh");
    expect(readFileSync("docs/exploitation/RUNBOOK.md", "utf8")).toContain("/opt/altair/restore.sh base.dump");
  });
  it("C12-133 : aucune sauvegarde ne dépasse la durée annoncée, photos de pointage comprises", () => {
    const script = readFileSync("deploy/backup.sh", "utf8");
    const dir = mkdtempSync(path.join(tmpdir(), "altair-sauvegardes-"));
    mkdirSync(path.join(dir, "backups"));
    const kinds = ["daily.dump", "manual.dump", "pre-deploy.dump", "daily.fichiers.tar", "manual.sql.gz"];
    for (const age of [1, BACKUP_KEEP_DAYS])
      for (const kind of kinds) {
        const file = path.join(dir, "backups", `altair-j${age}-${kind}`);
        writeFileSync(file, "x");
        const at = new Date(Date.now() - age * 86_400_000);
        utimesSync(file, at, at);
      }
    // Les lignes d'effacement du vrai script, jouées sur des fichiers fictifs.
    const lines = script.split("\n").filter((l) => l.startsWith("find backups "));
    expect(lines).toHaveLength(2);
    execFileSync("bash", ["-euc", lines.join("\n")], { cwd: dir });
    expect(readdirSync(path.join(dir, "backups")).sort()).toEqual(kinds.map((k) => `altair-j1-${k}`).sort());
    // Copie hors serveur : effacée au passage de la nuit qui suit ses 14 jours.
    const remote = Number(/--min-age (\d+)d/.exec(script)![1]);
    expect(remote + 1).toBeLessThanOrEqual(BACKUP_KEEP_DAYS);
  });
  it("C12-133 : les pages légales disent ce que deviennent les sauvegardes, et la reprise rappelle les effacements", () => {
    for (const page of ["confidentialite", "cgu", "sous-traitance"])
      expect(readFileSync(`src/app/${page}/page.tsx`, "utf8"), page).toContain("{BACKUP_KEEP_DAYS}");
    expect(restore).toContain("est revenu. Refaire ces effacements avant de rouvrir");
    expect(readFileSync("docs/exploitation/RUNBOOK.md", "utf8")).toContain("**Effacements à refaire** (C12-133)");
  });
  it("la sauvegarde continue quand il n'y a aucune sauvegarde d'avant mise en ligne", () => {
    expect(readFileSync("deploy/backup.sh", "utf8")).toContain("pre-deploy.dump 2>/dev/null || true; }");
  });
});

describe("déploiement : variables d'exploitation transmises à l'application", () => {
  it.each([
    "ALTAIR_RLS",
    "ALTAIR_SCHEDULER",
    "ALTAIR_HEARTBEAT_URL",
    "ALTAIR_MAIL_TRANSPORT",
    "ALTAIR_PUSH_TRANSPORT",
    "ALTAIR_CONTEXT_SYNC",
    "ALTAIR_RAPPELCONSO",
    "ALTAIR_DB_STATEMENT_TIMEOUT_MS",
    "ALTAIR_PLUSIEURS_SERVEURS",
    "ALTAIR_DOSSIER_PARTAGE",
    "ALTAIR_DOSSIER_PASSAGE",
  ])("%s", (name) => {
    // ALTAIR_SCHEDULER peut passer par ALTAIR_APP_SCHEDULER (conteneur worker, ARC-25, v0.623).
    expect(appBlock).toMatch(new RegExp(`\\n\\s+${name}: \\$\\{(ALTAIR_APP_SCHEDULER:-\\$\\{)?${name}:-`));
  });

  it("aucun transport simulé (mock) transmis en production", () => {
    expect(appBlock).not.toMatch(/_TRANSPORT:.*mock/);
    expect(appBlock).not.toMatch(/ALTAIR_(AI|META|PENNYLANE|OCR|GMAIL|BOOKING_PARTNERS)_TRANSPORT/);
  });

  it("PostgreSQL réglé : mémoire, transactions oubliées coupées, requêtes lentes journalisées", () => {
    for (const k of [
      "shared_buffers=",
      "work_mem=",
      "idle_in_transaction_session_timeout=",
      "log_min_duration_statement=",
      "log_parameter_max_length=0",
      "log_parameter_max_length_on_error=0",
      "max-size:",
      "max-file:",
    ])
      expect(dbBlock).toContain(k);
    expect(dbBlock).toMatch(/shm_size: \d+mb/);
  });
});

describe("connexions de l'application (TEC-004)", () => {
  it("délai maximal par défaut, réglable, jamais sous une seconde", () => {
    expect(poolLimits({})).toMatchObject({
      statement_timeout: 30_000,
      idle_in_transaction_session_timeout: 60_000,
      connectionTimeoutMillis: 15_000,
    });
    expect(poolLimits({ ALTAIR_DB_STATEMENT_TIMEOUT_MS: "45000" }).statement_timeout).toBe(45_000);
    expect(poolLimits({ ALTAIR_DB_STATEMENT_TIMEOUT_MS: "3600000" }).statement_timeout).toBe(120_000);
    expect(poolLimits({ ALTAIR_DB_STATEMENT_TIMEOUT_MS: "0" }).statement_timeout).toBe(30_000);
    expect(poolLimits({ ALTAIR_DB_STATEMENT_TIMEOUT_MS: "5" }).statement_timeout).toBe(30_000);
    expect(poolLimits({ ALTAIR_DB_STATEMENT_TIMEOUT_MS: "abc" }).statement_timeout).toBe(30_000);
  });
});

// Vitesse, tour 29 : une seule connexion ne préparait qu'une des deux copies ; l'autre faisait attendre la première personne.
describe("préchauffage après la mise en ligne", () => {
  const check = readFileSync("deploy/render-check.js", "utf8");
  const deploy = readFileSync("deploy/deploy.sh", "utf8");
  const warm = deploy.slice(deploy.indexOf("RENDER_CHECK_WARM=1"), deploy.indexOf("Déploiement réussi"));
  it("ouvre chaque page autant de fois à la fois qu'il y a de copies", () => {
    expect(warm).toContain("node - < render-check.js");
    expect(check).toContain('process.env.RENDER_CHECK_WARM === "1"');
    expect(check).toContain("process.env.ALTAIR_APP_WORKERS || 2");
    expect(check).toContain("Promise.all(Array.from({ length: COPIES }, open))");
  });
  it("reste sans effet sur le contrôle d'avant bascule, et un échec ne défait pas la mise en ligne", () => {
    expect(deploy.split("RENDER_CHECK_WARM").length).toBe(2);
    expect(deploy.indexOf("RENDER_CHECK_WARM=1")).toBeGreaterThan(
      deploy.indexOf('"$CANDIDATE" node - < render-check.js'),
    );
    expect(warm).toContain("|| true");
  });
});
