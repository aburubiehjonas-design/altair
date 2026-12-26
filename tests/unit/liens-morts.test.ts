import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { pathRemoved } from "@/lib/modules/removed";

/**
 * Audit RH du 23/12/2026 : « Documents non signés » menait à /equipe/signatures, une adresse sans page (erreur 404).
 * Chaque lien interne écrit en dur dans le code doit correspondre à une page ou une route de `src/app` (ou à un fichier de
 * `public`). Exclus : les modules retirés du code (`pathRemoved`, filtrés avant l'affichage) et l'archive des anciennes
 * versions. Les liens construits (`${…}`) sont contrôlés jusqu'à leur première partie variable, prise comme un segment.
 */
function files(dir: string, ok: (p: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? files(p, ok) : ok(p) ? [p] : [];
  });
}

const routes = files("src/app", (p) => /[\\/](page\.tsx|route\.tsx?)$/.test(p)).map((p) =>
  relative("src/app", p)
    .split(sep)
    .slice(0, -1)
    .filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@")),
);
const assets = new Set(files("public", () => true).map((p) => "/" + relative("public", p).split(sep).join("/")));

function exists(path: string): boolean {
  if (assets.has(path)) return true;
  const want = path.split("/").filter(Boolean);
  return routes.some((r) => {
    for (let i = 0; i < r.length; i++) {
      if (/^\[\[?\.\.\./.test(r[i]!)) return r[i]!.startsWith("[[") || i < want.length;
      if (i >= want.length) return false;
      if (want[i] !== "*" && !/^\[/.test(r[i]!) && r[i] !== want[i]) return false;
      // « /idees/gestion » n'est pas la fiche « gestion » : une page [id] attend un identifiant (C11-091).
      if (want[i] !== "*" && /^\[(?:id|\w+Id)\]$/.test(r[i]!) && !/\d/.test(want[i]!)) return false;
    }
    return r.length === want.length;
  });
}

describe("liens internes", () => {
  it("chaque lien écrit dans le code ouvre une page qui existe", () => {
    const bad = new Set<string>();
    for (const f of files("src", (p) => /\.tsx?$/.test(p) && !p.endsWith("archive.ts"))) {
      for (const m of readFileSync(f, "utf8").matchAll(/\bhref(?:=\{?|:\s*)(["'`])(\/[^"'`]*)\1/g)) {
        const raw = m[2]!
          .replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, "*")
          .split(/[?#]/)[0]!
          .replace(/(.)\/$/, "$1");
        // « /page* » : la partie variable est une suite de l'adresse (?e=…), pas un segment.
        const path = raw.replace(/([^/])\*+$/, "$1");
        if (path.startsWith("//") || /[^/]\*|\*[^/]/.test(path) || path.includes("${")) continue;
        if (!exists(path) && !pathRemoved(path)) bad.add(`${f} → ${path}`);
      }
    }
    expect([...bad]).toEqual([]);
  });
});
