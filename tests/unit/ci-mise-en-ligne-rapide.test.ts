import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Mise en ligne rapide : sur main, tests non refaits si le même code a déjà tout passé, images construites en parallèle.
// Garde-fous : rien ne part en ligne sans code testé (verify + e2e verts, ou même code déjà vert) ; la règle « même code »
// reste stricte (scripts/ci-deja-teste.mjs).
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const job = (name: string) => {
  const start = ci.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name}`).toBeGreaterThan(0);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};

describe("CI : mise en ligne rapide sans perdre la sécurité", () => {
  it("deploy attend les images, verify et e2e (ou le même code déjà testé)", () => {
    const deploy = job("deploy");
    expect(deploy).toMatch(/needs: \[deja-teste, images, verify, e2e\]/);
    expect(deploy).toContain("needs.images.result == 'success'");
    expect(deploy).toContain("needs.verify.result == 'success'");
    expect(deploy).toContain("needs.e2e.result == 'success'");
    expect(deploy).toContain("needs.e2e.result == 'skipped' && needs.deja-teste.outputs.ok == 'true'");
    expect(deploy).toContain("deploy.sh");
  });

  it("le raccourci « déjà testé » ne joue que sur un push (jamais sur une PR)", () => {
    expect(job("deja-teste")).toContain("if: github.event_name == 'push'");
  });

  it("tests, contrôles et e2e tournent dès que le code n'est pas déjà testé", () => {
    for (const name of ["tests", "checks", "e2e-parcours"])
      expect(job(name)).toContain("needs.deja-teste.outputs.ok != 'true'");
  });

  it("e2e en morceaux : le dernier prend tout le reste, « e2e » exige les morceaux verts", () => {
    const parcours = job("e2e-parcours");
    expect(parcours).toMatch(/- part: 3\n\s+skip: /);
    expect(parcours).not.toMatch(/- part: 3\n\s+only: /);
    expect(parcours).toContain('E2E_SKIP="${{ matrix.skip }}"');
    expect(job("e2e")).toContain('test "${{ needs.e2e-parcours.result }}" = success');
  });

  it("verify = tout : tests, contrôles, couverture ET parcours e2e (contrôle requis sur main)", () => {
    const verify = job("verify");
    expect(verify).toMatch(/needs: \[deja-teste, tests, checks, coverage, e2e-parcours, moteur-pdf\]/);
    expect(verify).toContain('test "${{ needs.e2e-parcours.result }}" = success');
  });

  it("la couverture tourne après les tests même quand « déjà testé ? » est sauté (PR)", () => {
    expect(job("coverage")).toContain("if: ${{ !cancelled() && needs.tests.result == 'success' }}");
  });

  it("pas d'étiquette « latest » sur des images construites avant la fin des tests", () => {
    expect(job("images")).not.toMatch(/:latest/);
  });

  it("main reste en file (une mise en ligne à la fois, l'ancienne version gardée si la nouvelle échoue)", () => {
    expect(ci).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
    expect(job("deploy")).toContain("group: deploy-production");
  });

  it("règle « même code » stricte : même arbre git et ancien main contenu dans la branche testée", () => {
    const script = readFileSync("scripts/ci-deja-teste.mjs", "utf8");
    expect(script).toContain("status=success");
    expect(script).toContain('run.event === "pull_request" && !(await contientAvant(run.head_sha))');
    expect(script).toContain("(await arbre(run.head_sha)) !== cible");
  });
});
