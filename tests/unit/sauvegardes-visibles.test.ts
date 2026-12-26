import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { backupCheck, parseBackupReport, readBackupReports } from "@/lib/platform/backup-status";
import { mustAlert } from "@/lib/platform/incidents";

// Audit 360°, chantier 14, C14-156 : une sauvegarde arrêtée se voit dans Admin ALTAIR › Site. Docker est imité, rien n'est sauvegardé.
const NOW = new Date("2026-12-25T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
const report = (ok: boolean, h: number, more = {}) =>
  parseBackupReport(JSON.stringify({ ok, at: hoursAgo(h), ...more }));
const check = (b: ReturnType<typeof report>, r: ReturnType<typeof report> = report(true, 48)) =>
  backupCheck({ backup: b, restore: r }, NOW);

const dirs: string[] = [];
const folder = () => {
  const d = mkdtempSync(path.join(tmpdir(), "altair-sauv-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Copie du script dans un dossier jetable ; le faux docker garde ce que l'application aurait reçu. */
function runBackup(label: string, dump: string) {
  const d = folder();
  copyFileSync("deploy/backup.sh", path.join(d, "backup.sh"));
  writeFileSync(path.join(d, ".env"), "POSTGRES_USER=x\n");
  writeFileSync(
    path.join(d, "docker"),
    `#!/usr/bin/env bash
case "$*" in
  *pg_dump*) ${dump} ;;
  *pg_restore*) cat > /dev/null ;;
  *"cat > /data/fichiers/etat-sauvegarde.tmp"*) cat > "${d}/etat-sauvegarde.json" ;;
  *) echo non ;;
esac
`,
  );
  chmodSync(path.join(d, "docker"), 0o755);
  const r = spawnSync("bash", [path.join(d, "backup.sh"), label], {
    env: { ...process.env, PATH: `${d}:${process.env.PATH}`, HOME: d },
    encoding: "utf8",
  });
  let got: string | null = null;
  try {
    got = readFileSync(path.join(d, "etat-sauvegarde.json"), "utf8");
  } catch {
    // Aucun relevé déposé.
  }
  return { d, status: r.status, got };
}

describe("sauvegardes visibles dans l'administration", () => {
  it("récente et testée : OK, avec sa taille et sa copie", () => {
    const c = check(report(true, 9, { octets: 250 * 1024 ** 2, distante: true }));
    expect(c.status).toBe("ok");
    expect(c.detail).toBe(
      "Dernière le 25/12/2026 04:00 (250 Mo), copiée hors du serveur. Restauration testée le 23/12/2026 13:00.",
    );
  });

  it("en retard, en échec ou test raté : signalé et la cloche sonne", () => {
    expect(check(report(true, 30)).status).toBe("attention");
    expect(check(report(true, 60)).status).toBe("panne");
    expect(check(report(false, 9)).status).toBe("panne");
    expect(check(report(true, 9), report(false, 48)).status).toBe("panne");
    expect(check(report(true, 9), report(true, 9 * 24)).status).toBe("attention");
    expect(mustAlert(check(report(true, 30)))).toBe(true);
  });

  it("jamais relevée ou illisible : inconnue, aucune date inventée", () => {
    expect(check(null, null)).toMatchObject({ status: "inconnu", parts: [] });
    for (const t of ["", "{", "null", '{"ok":true}', '{"ok":"oui","at":"2026-12-25T02:00:00Z"}'])
      expect(parseBackupReport(t)).toBeNull();
  });

  it("le script de la nuit dépose un relevé que l'administration sait lire", async () => {
    const { d, status, got } = runBackup("daily", "echo contenu");
    expect(status).toBe(0);
    expect(got).toMatch(/^\{"ok":true,/);
    const env = { ALTAIR_ENV: "production", ALTAIR_FILE_DIR: d };
    const reports = await readBackupReports(env);
    expect(reports!.backup).toMatchObject({ ok: true, bytes: 8, offsite: false });
    expect(reports!.restore).toBeNull();
    expect(await readBackupReports({ ALTAIR_FILE_DIR: d })).toBeNull();
  });

  it("un échec est relevé aussi ; une sauvegarde d'avant mise en ligne ne remplace pas celle de la nuit", () => {
    const ko = runBackup("daily", "exit 1");
    expect(ko.status).toBe(1);
    expect(parseBackupReport(ko.got!)).toMatchObject({ ok: false });
    expect(runBackup("pre-deploy", "echo contenu")).toMatchObject({ status: 0, got: null });
  });
});
