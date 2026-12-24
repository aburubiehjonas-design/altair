import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGE_COUPURE, sansCoupureErreur } from "@/lib/web/coupure-reseau";

type L = { error: string | null; email: string };

/** Premier argument de chaque `useActionState(...)`, génériques imbriqués compris (`useActionState<A<B>, FormData>(x)`). */
function actionsDe(code: string): string[] {
  const out: string[] = [];
  for (let i = code.indexOf("useActionState"); i >= 0; i = code.indexOf("useActionState", i + 1)) {
    let j = i + "useActionState".length;
    if (code[j] === "<")
      for (let depth = 0; j < code.length; j++) {
        if (code[j] === "<") depth++;
        else if (code[j] === ">" && code[j - 1] !== "=" && --depth === 0) {
          j++;
          break;
        }
      }
    if (code[j] !== "(") continue;
    const arg = code.slice(j + 1, j + 400).trimStart();
    // Fonction écrite sur place : elle doit elle-même passer par la garde.
    out.push(
      /^(async )?\(/.test(arg)
        ? /sansCoupure/.test(arg.split("IDLE")[0] ?? "")
          ? "sansCoupure"
          : "async"
        : (/^\w+/.exec(arg)?.[0] ?? "?"),
    );
  }
  return out;
}

describe("Coupure de réseau : Administratif, réglages, profil et pages publiques", () => {
  it("connexion et inscription : la coupure devient un message, l'e-mail tapé revient, le reste passe", async () => {
    const f = new FormData();
    f.set("email", "a@b.fr");
    const garde = (s: L, d: FormData) => ({ ...s, email: String(d.get("email") ?? "") });
    const r = await sansCoupureErreur<L>(() => Promise.reject(new TypeError("Failed to fetch")), garde)(
      { error: null, email: "" },
      f,
    );
    expect(r).toEqual({ error: MESSAGE_COUPURE, email: "a@b.fr" });
    const e = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/;307;" });
    await expect(sansCoupureErreur<L>(() => Promise.reject(e))({ error: null, email: "" }, f)).rejects.toBe(e);
  });
  it("dossier du contrôleur : une coupure propose « Réessayer », jamais « lien plus valable » ni une attente sans fin", () => {
    const view = readFileSync("src/app/controle/view.tsx", "utf8");
    expect(view).toMatch(/shareInfoAction\(token\)\.then\(setInfo, \(\) => setFailed\(true\)\)/);
    expect(view).toContain("Réessayer");
    expect(readFileSync("src/app/controle/actions.ts", "utf8")).toMatch(
      /console\.error\("\[controle\]", e\);\s+throw e;/,
    );
  });
  it("chaque formulaire de ces pages garde la saisie si le réseau coupe", () => {
    const dirs = [
      "(app)/administratif",
      "(app)/administration",
      "(app)/profil",
      "(app)/notifications",
      "(app)/plateforme",
      "login",
      "inscription",
      "mot-de-passe-oublie",
      "reinitialiser",
      "bienvenue",
    ];
    const nus: string[] = [];
    for (const d of dirs)
      for (const f of readdirSync(join("src/app", d), { recursive: true, encoding: "utf8" })) {
        if (!f.endsWith(".tsx")) continue;
        for (const a of actionsDe(readFileSync(join("src/app", d, f), "utf8")))
          if (a !== "sansCoupure" && a !== "sansCoupureErreur") nus.push(`${d}/${f} : ${a}`);
      }
    expect(nus).toEqual([]);
  });
  it("liens reçus par e-mail : un réseau coupé à l'ouverture propose de réessayer, jamais « Chargement… » sans fin", () => {
    for (const d of ["desabonnement", "demande-de-prix"]) {
      const code = readFileSync(join("src/app", d, "view.tsx"), "utf8");
      expect(code, d).not.toMatch(/InfoAction\(token\)\.then\(setInfo\)/);
      expect(code, d).toContain("<PublicLinkOffline");
    }
    const prix = readFileSync("src/app/demande-de-prix/view.tsx", "utf8");
    expect(prix).toContain("sansCoupure");
    expect(prix).not.toContain("<form action=");
  });
});
