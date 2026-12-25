import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { verifierConfirmation } from "@/components/ui/password-input";
import { periodLabel } from "@/lib/team/inspection-pack";
import { reseauJoignable } from "@/lib/web/reseau-joignable";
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
  it("dossier du contrôleur : réseau coupé au téléchargement, la page reste (CA05-02)", async () => {
    const view = readFileSync("src/app/controle/view.tsx", "utf8");
    // Seul « Ouvrir », dans un autre onglet, reste un formulaire ordinaire.
    expect(view.match(/<form [^>]*>/g)).toEqual([expect.stringContaining('target="_blank"')]);
    const appel = vi.fn();
    vi.stubGlobal("fetch", appel);
    appel.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await reseauJoignable()).toBe(false);
    appel.mockResolvedValueOnce(new Response("", { status: 502 }));
    expect(await reseauJoignable()).toBe(false);
    appel.mockResolvedValueOnce(new Response("", { status: 503 }));
    expect(await reseauJoignable()).toBe(true);
    vi.unstubAllGlobals();
  });
  it("période d'un dossier : « d'octobre », « de juillet » (CA05-03)", () => {
    expect(periodLabel("2026-10", "2026-12")).toBe("d'octobre 2026 à décembre 2026");
    expect(periodLabel("2026-07", "2026-08")).toBe("de juillet 2026 à août 2026");
    expect(periodLabel("2026-10", "2026-10")).toBe("octobre 2026");
  });
  it("chaque formulaire de ces pages garde la saisie si le réseau coupe", () => {
    const dirs = [
      "(app)/administratif",
      "(app)/administration",
      "(app)/profil",
      "(app)/notifications",
      "(app)/plateforme",
      "(app)/tablettes",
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
  it("C07-084 : dans tout ALTAIR, aucun formulaire ne reste sans garde", () => {
    const nus: string[] = [];
    for (const d of ["src/app", "src/components"])
      for (const f of readdirSync(d, { recursive: true, encoding: "utf8" })) {
        if (!f.endsWith(".tsx")) continue;
        const code = readFileSync(join(d, f), "utf8");
        for (const a of actionsDe(code)) {
          // Garde posée sur place, ou dans une fonction du même fichier (« const importer = … sansCoupure(…) »).
          const corps = new RegExp(`const ${a} =[\\s\\S]{0,600}?[sS]ansCoupure`);
          if (!/sansCoupure/i.test(a) && !corps.test(code)) nus.push(`${d}/${f} : ${a}`);
        }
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

  it("connexion et nouveau mot de passe : une coupure garde le mot de passe tapé, comme le dit le message", () => {
    const hook = readFileSync("src/components/ui/kept-submit.ts", "utf8");
    expect(hook.indexOf("estMessageCoupure(s?.error")).toBeGreaterThan(0);
    expect(hook.indexOf("estMessageCoupure(s?.error")).toBeLessThan(hook.indexOf('el.value = ""'));
    for (const f of ["src/app/login/login-form.tsx", "src/app/reinitialiser/reset-form.tsx"])
      expect(readFileSync(f, "utf8"), f).toContain("onSubmit={submit}");
  });

  it("contrastes forcés de Windows : le nom ALTAIR et les boutons restent dessinés, dans l'application et sur le site", () => {
    expect(readFileSync("src/components/brand/logo.tsx", "utf8")).toContain("data-wordmark");
    for (const f of ["src/app/globals.css", "src/app/decouvrir/site.css"]) {
      const css = readFileSync(f, "utf8").split("@media (forced-colors: active)")[1] ?? "";
      expect(css, f).toContain("[data-wordmark] { forced-color-adjust: none; background: CanvasText; }");
      expect(css, f).toContain("{ border: 1px solid; }");
    }
  });

  it("mots de passe différents : signalés avant l'envoi, sans vider les champs (tour 12)", () => {
    for (const f of ["inscription/signup-form", "reinitialiser/reset-form", "bienvenue/welcome-form"]) {
      const code = readFileSync(`src/app/${f}.tsx`, "utf8");
      expect(code, f).toContain("onInput={verifierConfirmation}");
      expect(code, f).toContain("onSubmit={submit}");
    }
    // Tour 47 de l'appli PLANNING : aussi pour changer son mot de passe (champ « next »), dans Mon compte et Mon espace.
    expect(readFileSync("src/app/(app)/profil/forms.tsx", "utf8")).toContain("onInput={verifierConfirmation}");
    const saisir = (password: string, confirm: string, champ = "password") => {
      let message = "";
      const champs: Record<string, unknown> = {
        [champ]: { value: password },
        confirm: { value: confirm, setCustomValidity: (m: string) => (message = m) },
      };
      verifierConfirmation({ currentTarget: { elements: { namedItem: (n: string) => champs[n] } } } as never);
      return message;
    };
    expect(saisir("Une phrase longue", "Une phrase longu")).toContain("ne correspondent pas");
    expect(saisir("Une phrase longue", "Une phrase longu", "next")).toContain("ne correspondent pas");
    expect(saisir("Une phrase longue", "Une phrase longue", "next")).toBe("");
    expect(saisir("Une phrase longue", "")).toBe("");
    expect(saisir("Une phrase longue", "Une phrase longue")).toBe("");
  });
  it("document signé par code ou refusé dans Mon espace : la page autour est relue (appli PLANNING, tour 50)", () => {
    const code = readFileSync("src/app/signer/signer-flow.tsx", "utf8");
    // Sans cela, « Je signe avec ma signature » et le nombre de documents à signer restaient à l'écran.
    expect(code).toMatch(/if \(!id \|\| !done\) return;\s+showToast\(done\);\s+router\.refresh\(\);/);
  });
});
