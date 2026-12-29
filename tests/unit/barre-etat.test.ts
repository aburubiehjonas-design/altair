import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { barreEtatScript } from "@/lib/web/barre-etat";
import { FRAME_COLOR } from "@/lib/pwa/module-apps";

/** Demande de Jonas du 29/12/2026 (capture iPhone) : rien au-dessus de l'en-tête de l'application au téléphone. */
type Taille = { innerWidth: number; innerHeight: number };
function jouer(t: Taille, ecran: [number, number] = [402, 874], ua = "iPhone AltairApp/commande") {
  const props: Record<string, string> = {};
  const couleurs: string[] = [];
  let tourner = () => {};
  const fenetre: Taille & Record<string, unknown> = {
    ...t,
    Capacitor: { Plugins: { StatusBar: { setBackgroundColor: (o: { color: string }) => couleurs.push(o.color) } } },
  };
  const style = {
    setProperty: (n: string, v: string) => (props[n] = v),
    removeProperty: (n: string) => delete props[n],
  };
  new Function("window", "document", "screen", "navigator", "addEventListener", `with(window){${barreEtatScript}}`)(
    fenetre,
    { documentElement: { style } },
    { width: ecran[0], height: ecran[1] },
    { userAgent: ua },
    (_: string, f: () => void) => (tourner = f),
  );
  return { props, couleurs, taille: (n: Taille) => (Object.assign(fenetre, n), tourner(), props) };
}

describe("haut de l'écran dans les applications des stores", () => {
  it("la page commence déjà sous l'heure : la place de l'encoche n'est pas gardée une seconde fois", () => {
    expect(jouer({ innerWidth: 402, innerHeight: 820 }).props["--encoche-haut"]).toBe("0px");
    expect(jouer({ innerWidth: 375, innerHeight: 647 }, [375, 667]).props["--encoche-haut"]).toBe("0px");
  });

  it("la page va jusqu'en haut, ou Android : l'encoche annoncée par le téléphone reste comptée", () => {
    expect(jouer({ innerWidth: 402, innerHeight: 874 }).props).toEqual({});
    expect(jouer({ innerWidth: 412, innerHeight: 800 }, [412, 915], "Android AltairApp/haccp").props).toEqual({});
  });

  it("est remesuré quand l'écran tourne", () => {
    const e = jouer({ innerWidth: 874, innerHeight: 402 });
    expect(e.props).toEqual({});
    expect(e.taille({ innerWidth: 402, innerHeight: 820 })["--encoche-haut"]).toBe("0px");
  });

  it("la bande de l'heure prend le gris de l'en-tête, plus le beige", () => {
    expect(jouer({ innerWidth: 402, innerHeight: 820 }).couleurs).toEqual([FRAME_COLOR]);
    expect(readFileSync("mobile/scripts/build-app.mjs", "utf8")).toContain(`GRIS_EN_TETE = "${FRAME_COLOR}"`);
  });

  it("aucun écran ne garde la place de l'encoche sans passer par la mesure", () => {
    const nus = execSync(
      `grep -rn "env(safe-area-inset-top" src/app src/components --include=*.tsx --include=*.css | grep -v "src/app/decouvrir" | grep -v "var(--encoche-haut,env(safe-area-inset-top))" || true`,
      { encoding: "utf8" },
    );
    expect(nus).toBe("");
  });

  it("l'annonce du suivi des pannes ne paraît ni au téléphone ni dans une application des stores", () => {
    const bandeau = readFileSync("src/app/(app)/cadre-bandeaux.tsx", "utf8");
    expect(bandeau.split("data-annonce-erreurs")[1]!.split(">")[0]).toContain("hidden lg:pointer-fine:flex");
    expect(readFileSync("src/app/(app)/layout.tsx", "utf8")).toMatch(/const annonceErreurs =\s+!storeApp &&/);
    expect(readFileSync("src/app/globals.css", "utf8")).toContain(
      "@media (max-width: 1023.98px) { header.brand-stripe::before { display: none; } }",
    );
  });
});
