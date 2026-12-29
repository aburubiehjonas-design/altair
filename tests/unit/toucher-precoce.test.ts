import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { toucherPrecoceScript } from "@/lib/web/toucher-precoce";

type Evenement = { type: string; target: Bouton; isTrusted: boolean };

/** Une page réduite à ce que le script lit : écouteurs, horloge, minuterie, et des boutons que React finit par écouter. */
class Bouton {
  type = "button";
  disabled = false;
  isConnected = true;
  ecoute = false;
  /** React repose les propriétés du bouton pendant le clic, avant d'appeler `onClick`. */
  repose = false;
  appels = 0;
  declare __reactProps$abc?: { onClick?: () => void };
  constructor(private readonly page: Page) {}
  closest() {
    return this;
  }
  pret(ecoute = true) {
    this.__reactProps$abc = { onClick: () => void this.appels++ };
    this.ecoute = ecoute;
  }
  click(isTrusted = false) {
    this.page.emettre({ type: "click", target: this, isTrusted });
    if (this.repose) this.__reactProps$abc = { onClick: () => void this.appels++ };
    if (this.ecoute) this.__reactProps$abc?.onClick?.();
  }
  toucher() {
    this.page.emettre({ type: "pointerdown", target: this, isTrusted: true });
    this.click(true);
  }
}
class Page {
  ecouteurs: Record<string, (e: Evenement) => void> = {};
  tour: (() => void) | null = null;
  heure = 0;
  constructor() {
    runInNewContext(toucherPrecoceScript, {
      document: { addEventListener: (n: string, f: (e: Evenement) => void) => (this.ecouteurs[n] = f) },
      Date: { now: () => this.heure },
      setInterval: (f: () => void) => {
        this.tour = f;
        return 1;
      },
      clearInterval: () => (this.tour = null),
    });
  }
  emettre(e: Evenement) {
    this.ecouteurs[e.type]?.(e);
  }
  attendre(ms = 500) {
    for (let t = 0; t < ms; t += 50) {
      this.heure += 50;
      this.tour?.();
    }
  }
}

describe("bouton touché avant que la page soit active (C11-194)", () => {
  it("rejoue le toucher une seule fois, dès que React écoute vraiment", () => {
    const page = new Page();
    const b = new Bouton(page);
    b.toucher();
    page.attendre();
    b.pret(false);
    page.attendre();
    expect(b.appels).toBe(0);
    b.ecoute = true;
    page.attendre();
    expect(b.appels).toBe(1);
    expect(page.tour).toBeNull();
  });

  it("reste à un seul clic quand React repose les propriétés pendant le clic (C11-196)", () => {
    const page = new Page();
    const b = new Bouton(page);
    b.repose = true;
    b.toucher();
    b.pret();
    page.attendre(2_000);
    expect(b.appels).toBe(1);
    b.click(true);
    expect(b.appels).toBe(2);
    expect(Object.getOwnPropertyDescriptor(b, "__reactProps$abc")?.writable).toBe(true);
  });

  it("deux touchers d'impatience n'en font qu'un, et seul le dernier bouton compte", () => {
    const page = new Page();
    const [a, b] = [new Bouton(page), new Bouton(page)];
    a.toucher();
    b.toucher();
    b.toucher();
    a.pret();
    b.pret();
    page.attendre();
    expect([a.appels, b.appels]).toEqual([0, 1]);
  });

  it("n'agit plus si on est passé à autre chose, ou trop tard", () => {
    const page = new Page();
    const [a, b] = [new Bouton(page), new Bouton(page)];
    a.toucher();
    page.emettre({ type: "keydown", target: b, isTrusted: true });
    a.pret();
    page.attendre();
    b.toucher();
    page.attendre(10_500);
    b.pret();
    page.attendre();
    expect([a.appels, b.appels]).toEqual([0, 0]);
  });

  it("laisse les envois de formulaire et les boutons déjà actifs", () => {
    const page = new Page();
    const [envoi, actif] = [new Bouton(page), new Bouton(page)];
    envoi.type = "submit";
    envoi.toucher();
    envoi.pret();
    page.attendre();
    expect(envoi.appels).toBe(0);
    actif.pret();
    actif.toucher();
    page.attendre();
    expect(actif.appels).toBe(1);
  });

  it("est posé en tête de page", () => {
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain(
      "<script nonce={nonce} dangerouslySetInnerHTML={{ __html: toucherPrecoceScript }} />",
    );
  });
});
