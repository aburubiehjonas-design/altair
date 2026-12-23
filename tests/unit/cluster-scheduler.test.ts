import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { noteSchedulerTick, receiveSchedulerTick } from "@/lib/services/platform/supervision";

// Test de charge 18 restaurants (13/12/2026) : 2 copies de l'application ; la passe du planificateur faite par une copie
// est relayée aux autres pour que la console de supervision soit juste quelle que soit la copie qui répond.
describe("plusieurs copies de l'application", () => {
  it("une passe relayée met à jour l'état si elle est plus récente", () => {
    noteSchedulerTick(new Date("2026-12-13T10:00:00Z"), 1200, null);
    expect(
      receiveSchedulerTick({ altairSchedulerTick: { at: "2026-12-13T10:15:00Z", durationMs: 900, error: null } }),
    ).toBe(true);
    expect(
      receiveSchedulerTick({ altairSchedulerTick: { at: "2026-12-13T10:05:00Z", durationMs: 900, error: null } }),
    ).toBe(false);
  });
  it("ignore les messages étrangers ou mal formés", () => {
    expect(receiveSchedulerTick(null)).toBe(false);
    expect(receiveSchedulerTick({ autre: 1 })).toBe(false);
    expect(receiveSchedulerTick({ altairSchedulerTick: { at: "pas une date" } })).toBe(false);
  });
  it("l'image lance le serveur par le script des copies, 2 par défaut", () => {
    const docker = readFileSync("Dockerfile", "utf8");
    expect(docker).toContain('CMD ["node", "cluster.cjs"]');
    expect(docker).toContain("scripts/cluster-server.cjs ./cluster.cjs");
    expect(readFileSync("deploy/docker-compose.prod.yml", "utf8")).toContain(
      "ALTAIR_APP_WORKERS: ${ALTAIR_APP_WORKERS:-2}",
    );
  });
  it("sauvegardes : 3 dernières d'avant mise en ligne, 7 jours de quotidiennes", () => {
    const b = readFileSync("deploy/backup.sh", "utf8");
    expect(b).toContain("pre-deploy.dump 2>/dev/null || true; } | tail -n +4");
    expect(b).toContain("-daily.dump' -mtime +6 -delete");
  });
});
