import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

/** « Pixel Launcher isn't responding » : le script de l'émulateur touche « Wait » et continue, au lieu de s'arrêter sans un mot. */
it("la fenêtre « ne répond pas » d'Android est fermée et l'essai continue", () => {
  const dir = mkdtempSync(join(tmpdir(), "anr-"));
  const adb = join(dir, "adb");
  writeFileSync(
    adb,
    `#!/usr/bin/env bash
case "$*" in
  *"cat /sdcard/ecran.xml"*) echo '<node text="Pixel Launcher isn&apos;t responding" /><node text="Wait" resource-id="android:id/aerr_wait" bounds="[10,20][30,60]" />' ;;
  *"input tap"*) echo "$*" >> "${dir}/touches" ;;
esac
`,
  );
  chmodSync(adb, 0o755);
  const s = readFileSync("tests/mobile/emulateur.sh", "utf8");
  const fonctions = ["ecran", "fermer_anr"].map((n) => {
    const at = s.indexOf(`${n}() {`);
    const ligne = s.slice(at, s.indexOf("\n", at));
    return ligne.endsWith("}") ? ligne : s.slice(at, s.indexOf("\n}\n", at) + 2);
  });
  const sortie = execFileSync("bash", ["-c", `set -euo pipefail\n${fonctions.join("\n")}\nfermer_anr\necho suite`], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
  });
  expect(sortie).toMatch(/suite\n$/);
  expect(readFileSync(join(dir, "touches"), "utf8")).toContain("input tap 20 40");
});
