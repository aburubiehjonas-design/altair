import { grandTexteScript } from "@/lib/web/grand-texte";
import { cesure } from "@/lib/format/cesure";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Card, Input } from "@/components/ui/primitives";
import { aRefermer, decalage, garderDansEcran } from "@/lib/web/volets-flottants";
import { ModuleError } from "@/components/shell/module-error";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MOIS, anneesProposees, moisChoisi } from "@/lib/format/mois-saisi";

vi.mock("next/navigation", async (vrai) => ({
  ...(await vrai<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => {} }),
}));

/** Audit 360°, chantier 11 : ce qui marche dans Chrome doit marcher dans Safari et Firefox. */
const tsx = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ f, code: readFileSync(join("src", f), "utf8") }));

describe("mois choisi par deux listes (Firefox, Safari sur ordinateur)", () => {
  it("donne « AAAA-MM » seulement quand les deux listes sont remplies", () => {
    expect(MOIS).toHaveLength(12);
    expect(moisChoisi("2026", "12")).toBe("2026-12");
    expect(moisChoisi("2026", "")).toBe("");
    expect(moisChoisi("", "03")).toBe("");
    expect(moisChoisi("", "")).toBe("");
  });

  it("propose les années utiles, valeur déjà enregistrée et bornes comprises", () => {
    expect(anneesProposees("", "", "", 2026)[0]).toBe("2028");
    expect(anneesProposees("", "", "", 2026).at(-1)).toBe("2016");
    expect(anneesProposees("2009-05", "", "", 2026).at(-1)).toBe("2009");
    expect(anneesProposees("2026-12", "", "2026-12", 2026)[0]).toBe("2026");
    expect(anneesProposees("2025-01", "2025-01", "2026-12", 2026)).toEqual(["2026", "2025"]);
  });

  it("garde le champ de l'appareil au premier affichage", () => {
    const html = renderToStaticMarkup(
      createElement(Input, { type: "month", name: "mois", id: "m", defaultValue: "2026-12", className: "w-40" }),
    );
    expect(html).toMatch(/^<input[^>]*type="month"/);
    expect(html).toContain('name="mois"');
    expect(html).toContain('value="2026-12"');
    expect(html).toContain("w-40");
  });

  it("aucun champ « mois » écrit sans la solution de secours", () => {
    const nus = tsx
      .filter(({ f }) => !f.endsWith("ui/month-input.tsx"))
      .filter(({ code }) => /<input\b(?:(?!\/>)[\s\S])*?type="(?:month|week)"/.test(code))
      .map(({ f }) => f);
    expect(nus).toEqual([]);
  });
});

describe("Safari", () => {
  it("aucune ligne de tableau ne sert de cadre : « relative » y est ignoré et le lien couvre toute la page", () => {
    const lignes = tsx.filter(({ code }) => /<tr\b(?:=>|[^>])*?\brelative\b/.test(code)).map(({ f }) => f);
    expect(lignes).toEqual([]);
  });
});

describe("petits volets flottants", () => {
  const volet = (position: string, dedans: unknown[] = []) => ({
    open: true,
    children: [
      { tagName: "SUMMARY", position: "static" },
      { tagName: "FORM", position },
    ] as unknown as HTMLCollection,
    contains: (n: Node | null) => dedans.includes(n),
  });
  const position = (e: Element) => (e as unknown as { position: string }).position;

  it("se referment quand on touche ailleurs ou à Échap ; un repli ordinaire reste ouvert", () => {
    const cible = {} as Node;
    const utilise = volet("absolute", [cible]);
    const autre = volet("absolute");
    const repli = volet("static");
    expect(aRefermer([utilise, autre, repli], cible, position)).toEqual([autre]);
    expect(aRefermer([utilise, autre, repli], null, position)).toEqual([utilise, autre]);
  });

  it("reviennent dans l'écran quand ils s'ouvrent près d'un bord", () => {
    expect(decalage(100, 300, 390)).toBe(0);
    expect(decalage(-69, 170, 390)).toBe(77);
    expect(decalage(150, 461, 390)).toBe(-79);
    // Plus large que l'écran : le bord gauche reste visible.
    expect(decalage(20, 500, 390)).toBe(-12);
  });
});

describe("marge d'une carte", () => {
  const classes = (className?: string) =>
    renderToStaticMarkup(createElement(Card, { className }))
      .match(/class="([^"]*)"/)![1]!
      .split(" ");
  it("la marge choisie par la page remplace celle de la carte (marge doublée au téléphone)", () => {
    expect(classes()).toEqual(expect.arrayContaining(["p-4", "sm:p-5"]));
    expect(classes("mt-4 sm:mt-6")).toContain("sm:p-5");
    for (const p of ["p-0", "overflow-hidden !p-0", "p-0! sm:p-0!", "p-3.5", "space-y-3 p-3"]) {
      expect(classes(p)).not.toContain("sm:p-5");
      expect(classes(p)).not.toContain("p-4");
    }
  });
});

describe("bandeau du haut", () => {
  it("garde sa place au défilement : aucune règle hors calque ne remplace « sticky »", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\.brand-stripe:not\(\.sticky\) \{ position: relative; \}/);
    expect(css).not.toMatch(/\.brand-stripe \{[^}]*position/);
  });
});

describe("page ouverte à plusieurs droits", () => {
  it("Marketing › Aujourd'hui et Rapport refusent clairement au lieu de planter (rôles RH, cuisine, chef, achats, salarié)", () => {
    const pages = tsx.filter(({ f }) => /marketing-aujourdhui\/(rapport\/)?page\.tsx$/.test(f));
    expect(pages).toHaveLength(2);
    for (const { code } of pages) expect(code).toMatch(/redirect\("\/acces-refuse\?permission=marketing\.view"\)/);
  });
});

describe("refus d'accès dans une page", () => {
  afterEach(() => vi.unstubAllGlobals());
  const ecran = (error: Error) =>
    renderToStaticMarkup(createElement(ModuleError, { error, reset: () => {}, module: "HACCP", home: "/haccp" }));
  it("explique le refus au lieu d'annoncer une panne", () => {
    const autre = ecran(new PermissionDeniedError("establishment"));
    expect(autre).toContain("appartient à un autre établissement");
    expect(autre).toContain('href="/haccp"');
    expect(autre).not.toContain("Cette page ne s");
    expect(ecran(new PermissionDeniedError("haccp.view"))).toContain("Accès réservé");
  });
  it("une vraie panne reste annoncée comme une panne", () => {
    // L'écran d'erreur ne s'affiche que dans le navigateur : il lit la page courante pour « Signaler ce problème ».
    vi.stubGlobal("window", { location: { pathname: "/haccp" } });
    vi.stubGlobal("document", { querySelector: () => null });
    expect(ecran(new Error("base coupée"))).toContain('data-module-error="HACCP"');
  });
});

describe("mesures de vitesse", () => {
  it("la fonction donnée à useReportWebVitals est fixe : recréée à chaque affichage, chaque mesure partait deux fois", () => {
    const usages = tsx.flatMap(({ code }) => [...code.matchAll(/useReportWebVitals\(([^)]*)/g)].map((m) => m[1]));
    expect(usages).toEqual(["onMetric"]);
    const { code } = tsx.find(({ f }) => f.endsWith("pwa/vitals-reporter.tsx"))!;
    expect(code).toMatch(/^function onMetric\(/m); // au niveau du module, jamais dans le composant
    expect(code).toContain("onMetric={onMetric}");
  });
});

describe("tablette en paysage (1024 px)", () => {
  it("les tableaux de saisie à colonnes fixes des avoirs n'apparaissent qu'à partir de 1280 px : le produit n'avait plus de place", () => {
    const morceaux = tsx.filter(({ f }) => /achats\/avoirs\/(?:credit-forms|avoir-\w+)\.tsx$/.test(f));
    expect(morceaux.map(({ f }) => f.split("/").at(-1))).toEqual(
      expect.arrayContaining(["avoir-ligne.tsx", "avoir-lignes.tsx", "credit-forms.tsx"]),
    );
    const code = morceaux.map((m) => m.code).join("\n");
    expect(readFileSync(join(process.cwd(), "src/app/(app)/achats/avoirs/avoir-commun.ts"), "utf8")).toContain(
      'const GRID = "xl:grid-cols-[',
    );
    expect(code).not.toMatch(/lg:col-span|lg:hidden|lg:grid"/);
  });
});

describe("texte du téléphone à 200 %", () => {
  it("rien ne reste collé par-dessus la liste, une seule colonne même pour les cartes larges", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const bloc = css.slice(css.indexOf(":where([data-grand-texte]) {"));
    // Un menu ouvert garde une vraie largeur : cette règle reste la dernière du bloc.
    expect(bloc.slice(0, bloc.indexOf("\n}")).trimEnd()).toMatch(
      /:is\(details > \.absolute, \[role="menu"\], \[role="tooltip"\]\) \{ min-width: min\(14rem, [^}]+\}$/,
    );
    expect(bloc).toContain("main .sticky:not(th, td) { position: relative; inset: auto; }");
    expect(bloc).toMatch(
      /\.grid-cols-2, \.grid-cols-3, \.grid-cols-4\) > \[class\*="col-span-"\] \{ grid-column: auto; \}/,
    );
  });
  it("la règle suit aussi le réglage de l'iPhone, qui fixe la racine en pixels", () => {
    const joue = (largeur: number, racine: number, posee = "") => {
      const marque: Record<string, boolean> = {};
      const ecoutes: (() => void)[] = [];
      const documentElement = {
        clientWidth: largeur,
        style: { fontSize: posee },
        toggleAttribute: (n: string, v: boolean) => (marque[n] = v),
      };
      new Function("document", "getComputedStyle", "innerWidth", "screen", "addEventListener", grandTexteScript)(
        { documentElement, addEventListener: (_: string, f: () => void) => ecoutes.push(f) },
        () => ({ fontSize: `${racine}px` }),
        980,
        { width: largeur },
        (_: string, f: () => void) => ecoutes.push(f),
      );
      // innerWidth (980 ici) gonfle quand un élément dépasse : la marque ne doit pas sauter au passage suivant.
      const avant = marque["data-grand-texte"];
      expect(ecoutes).toHaveLength(2);
      for (const f of ecoutes) {
        f();
        expect(marque["data-grand-texte"]).toBe(avant);
      }
      return avant;
    };
    expect(joue(390, 25.6)).toBe(true); // iPhone, texte au maximum
    expect(joue(390, 16, "25.6px")).toBe(true); // « Réduire les animations » : la taille calculée est encore l'ancienne
    expect(joue(390, 32)).toBe(true); // police du navigateur à 200 %
    expect(joue(320, 16)).toBe(false);
    expect(joue(390, 17)).toBe(false);
  });
  it("la cloche grandit comme son compteur (rem), sinon il la recouvre", () => {
    const { code } = tsx.find(({ f }) => f.endsWith("notifications/bell.tsx"))!;
    expect(code).toMatch(/<Bell className="h-4\.5 w-4\.5"/);
  });
});

describe("fenêtres posées par-dessus la page", () => {
  it("chaque fenêtre `aria-modal` garde le clavier (DialogKeyboard)", () => {
    const fautes = tsx
      .filter(({ code }) => /aria-modal="true"/.test(code) && !code.includes("<DialogKeyboard"))
      .map(({ f }) => f);
    expect(fautes).toEqual([]);
    expect(tsx.find(({ f }) => f.endsWith("planning/panel.tsx"))!.code).toContain('role="dialog"');
  });
  it("la page derrière ne défile pas", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    expect(css).toMatch(/html:has\(\[aria-modal="true"\][^{]*\{ overflow: hidden;/);
    expect(css).toMatch(/html:has\(dialog:modal\) \{ overflow: hidden;/);
    // Le panneau d'aide s'ouvre à côté de la page sur grand écran (`show()`) : elle doit continuer à défiler.
    expect(css).not.toMatch(/html:has\([^)]*dialog\[open\]/);
  });
});

describe("lignes dessinées seulement à l'écran (content-visibility)", () => {
  it("retiennent leur hauteur, jamais leur largeur (Firefox : la page s'élargissait à chaque volet ouvert)", () => {
    const css = ["app/(app)/haccp/haccp.css", "components/ui/phone-cards.css", "app/globals.css"].map((f) => ({
      f,
      code: readFileSync(join(process.cwd(), "src", f), "utf8"),
    }));
    const fautes = [...tsx, ...css].filter(({ code }) => /contain-intrinsic-(?:size|width|inline)/.test(code));
    expect(fautes.map(({ f }) => f)).toEqual([]);
  });
});

describe("grilles qui se remplissent seules", () => {
  it("une case ne demande jamais plus que la largeur disponible (sinon elle sort de la carte)", () => {
    const fautes = tsx.filter(({ code }) => /auto-fi(?:t|ll),minmax\([\d.]+rem,/.test(code)).map(({ f }) => f);
    expect(fautes).toEqual([]);
  });
});

describe("volets ouverts au téléphone", () => {
  const de = (fin: string) => tsx.find(({ f }) => f.endsWith(fin))!.code;
  it("la bulle « ? » et le menu Mon compte sont ramenés dans l'écran à l'ouverture", () => {
    expect(de("ui/bulle.tsx")).toMatch(/ref=\{poser\}\s+role="tooltip"/);
    expect(de("ui/bulle.tsx")).toMatch(/placerVolet\(bulle\)/);
    expect(de("shell/account-menu.tsx")).toMatch(/ref=\{placerVolet\}\s+role="menu"/);
  });
  it("un volet ouvert avant que la page soit active est replacé lui aussi", () => {
    expect(de("shell/floating-details.tsx")).toContain('document.querySelectorAll("details[open]").forEach(placer)');
  });
  it("un volet ramené dans l'écran l'est par une marge : la page ne garde pas sa largeur d'avant", () => {
    const style: Record<string, string> = {};
    const volet = (droite: boolean) =>
      ({
        style,
        getBoundingClientRect() {
          const m = parseFloat((droite ? style.marginRight : style.marginLeft) || "0") * (droite ? -1 : 1);
          return { left: 134 + m, right: 390 + m };
        },
      }) as unknown as HTMLElement;
    vi.stubGlobal("document", { documentElement: { clientWidth: 320 } });
    vi.stubGlobal("getComputedStyle", () => ({ zoom: "1" }));
    garderDansEcran(volet(false));
    expect(style).toMatchObject({ transition: "none", marginLeft: "-78px", marginRight: "" });
    garderDansEcran(volet(true));
    expect(style).toMatchObject({ marginLeft: "", marginRight: "78px" });
    vi.unstubAllGlobals();
  });
  it("sur ordinateur, un volet déjà dans l'écran reste sous son bouton (l'application y est réduite à 87,5 %)", () => {
    const style: Record<string, string> = {};
    const volet = (left: number, right: number) =>
      ({
        style,
        currentCSSZoom: 0.875,
        getBoundingClientRect() {
          const m = parseFloat(style.marginLeft || "0") * 0.875;
          return { left: left + m, right: right + m };
        },
      }) as unknown as HTMLElement;
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", { documentElement: { clientWidth: 1440, currentCSSZoom: 0.875 } });
    // Menu Mon compte : il s'écartait de 167 px de son bouton.
    garderDansEcran(volet(1195, 1419));
    expect(style).toMatchObject({ marginLeft: "", marginRight: "" });
    // Volet qui dépasse vraiment : ramené à 8 px du bord, marge comptée avant réduction.
    garderDansEcran(volet(1243, 1467));
    expect(style.marginLeft).toBe("-40px");
    vi.unstubAllGlobals();
  });
  it("le panneau des chiffres du planning laisse voir la grille et reste au-dessus des onglets", () => {
    const code = de("planning/stats-dock.tsx");
    expect(code).toMatch(
      /sticky \[@media\(max-height:640px\)\]:static bottom-\[var\(--tabbar-h,0px\)\][^"]*max-h-\[60dvh\]/,
    );
    expect(code).toContain('ref={body} className="min-h-0 overflow-auto"');
    // Écran bas : il s'ouvre sous la grille, l'écran y descend.
    expect(code).toContain("if (!open) montrer();");
  });
});

it("bandeau du panier : une seule ligne de détail au téléphone, message hors ligne en entier", () => {
  const { code } = tsx.find(({ f }) => f.endsWith("achats/catalogue/panier-apercu.tsx"))!;
  const bandeau = code.slice(code.indexOf("data-cart-banner\n"));
  expect(bandeau).toContain('${offline ? "" : "truncate [[data-grand-texte]_&]:hidden"}');
});

it("écran bas (téléphone couché, zoom de l'ordinateur) : filtres du catalogue et total d'une fiche ne restent pas collés", () => {
  for (const fin of ["achats/catalogue/barre-produits.tsx", "menus/recipe-form-pied.tsx"]) {
    const colles = tsx
      .find(({ f }) => f.endsWith(fin))!
      .code.match(/"[^"]*(?:sticky top-16|sm:sticky)[^"]*"|"sticky \[[^"]*"/g);
    expect(colles?.length, fin).toBeGreaterThan(0);
    for (const c of colles!) expect(c).toContain("[@media(max-height:640px)]:static");
  }
});

describe("petit téléphone (320 px) : aucun mot coupé net, aucune colonne écrasée", () => {
  const de = (fin: string) => tsx.find(({ f }) => f.endsWith(fin))!.code;
  it("le prix d'une offre passe sous le fournisseur au lieu d'écrire son nom une lettre par ligne", () => {
    expect(de("[id]/product-offers.tsx")).toMatch(
      /flex-1 basis-40">\s+<p className="font-semibold">\{r\.offer\.supplier/,
    );
  });
  it("les étiquettes passent à la ligne, le nom garde sa place", () => {
    expect(de("administratif/controles/page.tsx")).toContain("flex-1 basis-40");
    expect(de("administratif/postes/page.tsx")).toContain("flex-1 basis-40");
    expect(de("banque/releves/page.tsx").match(/flex-1 basis-20/g)).toHaveLength(3);
    for (const f of ["clients/nouvelle/page.tsx", "factures/deposer/page.tsx"])
      expect(de(f)).toMatch(/h-10 shrink-0[^>]*>\s*Changer/);
  });
  it("« D'où vient ce chiffre ? » s'écrit sur une colonne dans une carte étroite, mots coupés avec un trait d'union", () => {
    expect(de("finance/figure.tsx")).toMatch(
      /<dl\s+className="mt-2 grid grid-cols-1 [^"]*@min-\[20rem\]:grid-cols-[^"]*"\s+style=\{\{ hyphens: "auto"/,
    );
  });
  it("les mots longs se coupent avec un trait d'union, et le texte reste le même", () => {
    expect(cesure("Très satisfaisant")).toBe("Très satis\u00adfaisant");
    expect(cesure("septembre")).toBe("sep\u00adtembre");
    expect(cesure("À corriger d'urgence")).toBe("À corriger d'ur\u00adgence");
    expect(cesure("À améliorer")).toBe("À améliorer");
  });
});

describe("texte d'un seul tenant dans une ligne qui se replie", () => {
  it("rétrécit et passe à la ligne au lieu d'élargir la page, sauf blocs flex-1 et étiquettes insécables", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/main { overflow-wrap: break-word; }/);
    expect(css).toMatch(/main \.flex-wrap > :is\(span, p\):not\(\.flex-1, \.whitespace-nowrap\) { min-width: 0; }/);
  });
});

describe("planning du jour dans une fenêtre étroite (iPad partagé en deux)", () => {
  it("une heure sur deux et une colonne de noms plus courte, sur toutes les lignes", () => {
    const vue = readFileSync("src/app/(app)/planning/day-view.tsx", "utf8");
    expect(vue).toContain('h % 4 === 0 && "max-sm:hidden"');
    for (const f of ["day-view", "staff-strip"]) {
      const code = readFileSync(`src/app/(app)/planning/${f}.tsx`, "utf8");
      const larges = code.match(/grid-cols-\[9rem_1fr\]/g)!.length;
      expect(code.match(/max-sm:grid-cols-\[5\.5rem_1fr\]/g)).toHaveLength(larges);
    }
  });
});

/** Safari : un choix de 150 lettres dans une liste déroulante faisait 1 193 px de large au téléphone (lot 30). */
it("une liste déroulante au texte très long n'élargit pas la page dans Safari", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  expect(/^select:not\(\[multiple\], \[size\]\) \{[^}]*\}/m.exec(css)?.[0]).toContain("overflow: clip");
});

/** À 320 px, un bloc d'au moins 256 px dépassait de sa carte (motif de réouverture d'un mois, tour 68). */
it("une largeur minimale de 240 px ou plus ne dépasse jamais son cadre", () => {
  const fautes = tsx.flatMap(({ f, code }) =>
    [...code.matchAll(/(?<=["'`])[^"'`\n]*(?<=["'` ])min-w-(?:6\d|7\d|8\d|9\d)(?=["'` ])[^"'`\n]*/g)]
      .map((m) => m[0])
      .filter((c) => !/\b(absolute|fixed)\b/.test(c))
      .map((c) => `${f} : ${c}`),
  );
  expect(fautes, "écrire « min-w-[min(16rem,100%)] »").toEqual([]);
});
