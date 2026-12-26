import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { signedTemperature, typedTemperature } from "@/components/haccp/temperature-input";
import { dueLabel, heure } from "@/lib/haccp/now";
import { statusLabel } from "@/app/(app)/haccp/module-tiles";
import { thermoHint } from "@/app/(app)/haccp/tablet-home";
import { sealVerifyUrl } from "@/lib/services/haccp/haccp-seal";
import { newcomerSteps, personnelHint, personnelStatus, HYGIENE_RULES } from "@/lib/haccp/personnel";
import { HACCP_REGISTER_GROUPS } from "@/lib/haccp/sections";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

/** Lot 5 de l'audit HACCP (v0.615) : finitions. */
describe("UX-A4 : congélateur, le signe « − » est prérempli d'après la plage", () => {
  // Frappes successives dans le champ, comme sur le clavier numérique de l'iPhone (pas de touche « − »).
  const type = (keys: string[], start: { neg: boolean; digits: string }, defaultNeg: boolean) =>
    keys.reduce((st, raw) => typedTemperature(raw, st, defaultNeg), start);

  it("taper « 19 » sur un congélateur enregistre −19 °C", () => {
    // Le champ affiche « − » ; on tape 1 puis 9 derrière.
    const st = type(["−1", "−19"], { neg: true, digits: "" }, true);
    expect(signedTemperature(st.neg, st.digits)).toBe("-19");
  });
  it("champ effacé puis retapé, ou tout sélectionné et remplacé : toujours −19", () => {
    const cleared = type(["−19", ""], { neg: true, digits: "" }, true);
    expect(cleared).toEqual({ neg: true, digits: "" });
    const retyped = type(["1", "19"], cleared, true);
    expect(signedTemperature(retyped.neg, retyped.digits)).toBe("-19");
    const replaced = typedTemperature("19", { neg: true, digits: "21" }, true);
    expect(signedTemperature(replaced.neg, replaced.digits)).toBe("-19");
  });
  it("le bouton ± reste le seul moyen de passer en positif ; un frigo reste positif", () => {
    const positive = type(["1", "19"], { neg: false, digits: "" }, true); // ± touché avant de taper
    expect(signedTemperature(positive.neg, positive.digits)).toBe("19");
    const fridge = type(["3", "3,5"], { neg: false, digits: "" }, false);
    expect(signedTemperature(fridge.neg, fridge.digits)).toBe("3,5");
  });
  it("plus de valeur d'exemple « 3,5 » dans le champ de relevé", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/(app)/haccp/round-form.tsx", "utf8");
    expect(src).not.toContain('placeholder="3,5"');
    expect(src).toContain("defaultNeg={negative}");
  });
});

describe("HX-29 : heures insécables et pluriels accordés", () => {
  it("« 15 h 00 » ne se coupe jamais", () => {
    expect(heure("15:00")).toBe("15\u00a0h\u00a000");
    expect(dueLabel({ dueBy: "15:00", state: "maintenant" }, "14:00")).not.toMatch(/\d h|h \d/);
  });
  it("« 1 étiquette », « 3 étiquettes », jamais « étiquette(s) »", () => {
    expect(statusLabel("info", 1, null, "étiquette")).toBe("1 étiquette aujourd'hui");
    expect(statusLabel("info", 3, null, "étiquette")).toBe("3 étiquettes aujourd'hui");
    expect(statusLabel("info", 2, null, "livraison contrôlée")).toBe("2 livraisons contrôlées aujourd'hui");
    expect(thermoHint({ total: 3, due: 0, unreliable: 2, soon: 0 })).toBe("2 non fiables : revérifier");
  });
  it("le sélecteur d'établissement ne dépasse plus de l'écran (largeur bornée par son conteneur)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/components/ui/establishment-select.tsx", "utf8");
    expect(src).not.toContain("max-w-[80vw]");
    expect(src).toContain("max-w-full");
  });
});

describe("HX-30 : « Tout le HACCP » au téléphone, moins de 150 mots", () => {
  it("toutes les pages restent, les phrases d'aide sont cachées au téléphone", async () => {
    const { HaccpHub } = await import("@/app/(app)/haccp/registres/hub");
    const allowed = HACCP_REGISTER_GROUPS.flatMap((g) => g.items.map((i) => i.href));
    const html = renderToStaticMarkup(createElement(HaccpHub, { allowed, statuses: null }));
    for (const h of allowed) expect(html).toContain(`href="${h}"`);
    // Texte visible au téléphone : sans les éléments « max-sm:hidden » ni « sr-only », sans attributs.
    const phone = html
      .replace(/<(span|p)[^>]*class="[^"]*(max-sm:hidden|sr-only)[^"]*"[^>]*>[\s\S]*?<\/\1>/g, " ")
      .replace(/<[^>]+>/g, " ");
    const words = phone.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w));
    // + titre « Tout le HACCP » et description « Toutes les pages HACCP. » de l'en-tête.
    expect(words.length + 7).toBeLessThan(150);
  });
});

describe("HX-32 : le QR du sceau pointe vers https://altair.paris", () => {
  it("en production, quelle que soit l'adresse du serveur", () => {
    for (const o of ["http://localhost:3000", "", "https://altair.klencio.fr/", "http://10.0.0.4:3000"]) {
      expect(sealVerifyUrl(o, "abc", { NODE_ENV: "production" })).toBe("https://altair.paris/verifier/abc");
    }
  });
  it("ancienne adresse remplacée partout ; en local l'adresse du serveur reste", () => {
    expect(sealVerifyUrl("https://altair.klencio.fr", "t", { NODE_ENV: "development" })).toBe(
      "https://altair.paris/verifier/t",
    );
    expect(sealVerifyUrl("http://localhost:3000/", "t", { NODE_ENV: "development" })).toBe(
      "http://localhost:3000/verifier/t",
    );
  });
});

describe("HX-33 : accueil hygiène du nouvel arrivant", () => {
  it("3 gestes, formation selon l'obligation de l'établissement", () => {
    const ok = newcomerSteps(true);
    expect(ok.map((s) => s.title)).toEqual(["Signer les règles", "Montrer les gestes", "Formation hygiène"]);
    expect(ok[0]!.text).toContain(`${HYGIENE_RULES.length} règles`);
    expect(ok[2]!.text).toMatch(/Pas obligatoire/);
    expect(newcomerSteps(false)[2]!.text).toMatch(/À prévoir/);
  });
  it("phrase de la tuile au pluriel accordé", () => {
    const row = (id: string) => ({
      employeeId: id,
      name: id,
      team: "",
      training: null,
      signedAt: null,
      signedVersion: null,
    });
    const st = personnelStatus(
      [
        { ...row("a"), training: { id: "t", title: "", doneOn: "2026-01-01", validUntil: null, hasFile: true } },
        row("b"),
        row("c"),
      ],
      "2026-12-19",
    );
    expect(personnelHint(st)).toBe("3 signatures des règles à faire");
  });
});
