import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Une page rangée en plusieurs fichiers : son code, suivi de celui des morceaux qu'elle importe avec « ./ ». */
export function lirePage(page: string): string {
  const vus = new Map<string, string>();
  const lire = (file: string) => {
    if (vus.has(file)) return;
    const code = readFileSync(file, "utf8");
    vus.set(file, code);
    for (const [, nom] of code.matchAll(/from "\.\/([\w-]+)"/g))
      for (const suite of [".tsx", ".ts"]) {
        const morceau = join(dirname(file), nom! + suite);
        if (nom !== "actions" && existsSync(morceau)) lire(morceau);
      }
  };
  lire(page);
  return [...vus.values()].join("\n");
}
