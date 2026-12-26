import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RELEASES } from "@/lib/releases";
import { releaseHref } from "@/lib/releases/links";
import { CURRENT_ESTABLISHMENT } from "@/lib/shell/settings-index";

/**
 * Audit du 23/12/2026 (PL-01) : 117 liens « Ouvrir » des Nouveautés menaient à une page retirée (l'accueil s'ouvrait)
 * ou introuvable. Chaque lien encore proposé doit viser une page qui existe, ou une ancienne adresse redirigée
 * vers sa nouvelle place (`next.config.ts`).
 */
const MOVED = ["/rh/affichages", "/ma-carte", "/affichage", "/calendrier-marketing", "/canva"];

function routes(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) routes(p, out);
    else if (/^(page|route)\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}

const patterns = routes("src/app").map((f) => {
  const segs = f
    .split(/[\\/]/)
    .slice(2, -1)
    .filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@"));
  const body = segs
    .map((s) =>
      s.startsWith("[[...")
        ? "(?:/.*)?"
        : s.startsWith("[...")
          ? "/.+"
          : /^\[(?:id|\w+Id)\]$/.test(s)
            ? // Une fiche a un identifiant : « /idees/gestion », page retirée, passait pour la fiche « gestion » (C11-091).
              `/(?:[0-9a-f]{8}-[0-9a-f-]{27}|${CURRENT_ESTABLISHMENT})`
            : s.startsWith("[")
              ? "/[^/]+"
              : `/${s.replace(/\./g, "\\.")}`,
    )
    .join("");
  return new RegExp(`^${body || "/"}/?$`);
});

describe("liens des Nouveautés", () => {
  it("chaque lien « Ouvrir » vise une page qui existe", () => {
    const bad: string[] = [];
    for (const r of RELEASES)
      for (const h of r.highlights) {
        const href = releaseHref(h.href);
        if (!href) continue;
        const path = href.split(/[?#]/)[0]!;
        if (MOVED.some((m) => path === m || path.startsWith(`${m}/`))) continue;
        if (!patterns.some((re) => re.test(path))) bad.push(`v${r.version} → ${href}`);
      }
    expect(bad).toEqual([]);
  });

  it("une page retirée ne reçoit plus de lien", () => {
    expect(releaseHref("/plateforme/haccp")).toBeNull();
    expect(releaseHref("/commercial?vue=colonnes")).toBeNull();
    expect(releaseHref("/messages")).toBeNull();
    expect(releaseHref("/idees/gestion")).toBeNull();
    expect(releaseHref("/administratif/affichage")).toBe("/administratif/affichage");
  });
});
