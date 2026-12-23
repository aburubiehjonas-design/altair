import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { saisiePrecoceScript } from "@/lib/web/saisie-precoce";

/** Champ minimal : une valeur, et les événements reçus une fois React en place. */
class Champ {
  tagName = "SELECT";
  type = "select-one";
  multiple = false;
  disabled = false;
  isConnected = true;
  checked = false;
  recus: (string | boolean)[] = [];
  #v = "";
  get value() {
    return this.#v;
  }
  set value(v: string) {
    this.#v = v;
  }
  dispatchEvent(e: { type: string }) {
    ecouteurs[e.type]?.({ type: e.type, target: this });
    this.react(e.type);
  }
  click() {
    this.checked = !this.checked;
    ecouteurs.click!({ type: "click", target: this });
    this.react("click");
    ecouteurs.change!({ type: "change", target: this });
  }
  /** React : n'appelle `onChange` qu'une fois le champ réellement écouté (au clic pour une case, au changement sinon). */
  ecoute = false;
  react(evenement: string) {
    if (!this.ecoute || evenement !== (this.type === "checkbox" ? "click" : "change")) return;
    (this as unknown as { __reactProps$abc?: { onChange?: () => void } }).__reactProps$abc?.onChange?.();
  }
}
let ecouteurs: Record<string, (e: { type: string; target: Champ }) => void> = {};

function page() {
  ecouteurs = {};
  let tour: (() => void) | null = null;
  let heure = 0;
  runInNewContext(saisiePrecoceScript, {
    document: { addEventListener: (n: string, f: (e: { type: string; target: Champ }) => void) => (ecouteurs[n] = f) },
    Event: class {
      constructor(public type: string) {}
    },
    Date: { now: () => heure },
    setInterval: (f: () => void) => {
      tour = f;
      return 1;
    },
    clearInterval: () => (tour = null),
  });
  return {
    choisir(c: Champ, v: string) {
      c.value = v;
      c.dispatchEvent({ type: "input" });
      c.dispatchEvent({ type: "change" });
    },
    tours(n: number) {
      for (let i = 0; i < n; i++) tour?.();
    },
    avancer: (ms: number) => (heure += ms),
    enAttente: () => tour !== null,
  };
}
/** React marque le champ ; il ne l'écoute qu'après `ecoute = true`. */
const marquer = (c: Champ) =>
  Object.assign(c, { __reactProps$abc: { onChange: () => c.recus.push(c.type === "checkbox" ? c.checked : c.value) } });
const activer = (c: Champ) => Object.assign(marquer(c), { ecoute: true });

describe("saisie faite pendant le chargement de la page", () => {
  it("rejoue une seule fois un choix effacé par la prise en main", () => {
    const p = page();
    const c = new Champ();
    p.choisir(c, "__nouveau");
    p.tours(3);
    activer(c);
    p.tours(1);
    c.value = ""; // React remet la liste à sa valeur d'origine
    p.tours(4);
    expect(c.value).toBe("__nouveau");
    expect(c.recus).toEqual(["__nouveau"]);
    expect(p.enAttente()).toBe(false);
  });

  it("garde un choix fait quand le champ est marqué mais pas encore écouté", () => {
    const p = page();
    const c = marquer(new Champ());
    p.choisir(c, "a");
    p.tours(5); // appareil lent : plusieurs essais avant l'écoute
    expect(c.recus).toEqual([]);
    c.value = "";
    c.ecoute = true;
    p.tours(4);
    expect(c.value).toBe("a");
    expect(c.recus).toEqual(["a"]);
    expect(p.enAttente()).toBe(false);
  });

  it("remet la valeur quand la prise en main tombe entre « input » et « change »", () => {
    const p = page();
    const c = new Champ();
    c.value = "a";
    c.dispatchEvent({ type: "input" });
    activer(c);
    c.value = "";
    c.dispatchEvent({ type: "change" });
    p.tours(4);
    expect(c.value).toBe("a");
    expect(c.recus).toEqual(["a"]);
  });

  it("ne rejoue jamais une saisie déjà reçue, même si le formulaire vide ensuite le champ", () => {
    const p = page();
    const c = activer(new Champ());
    p.choisir(c, "a");
    c.value = ""; // liste « Ajouter… » qui se vide après chaque choix
    p.tours(5);
    p.choisir(c, "b");
    p.tours(5);
    expect(c.recus).toEqual(["a", "b"]);
    const k = activer(Object.assign(new Champ(), { tagName: "INPUT", type: "checkbox" }));
    k.click();
    p.tours(5);
    expect(k.recus).toEqual([true]);
  });

  it("coche la case comme l'a fait la personne", () => {
    const p = page();
    const c = Object.assign(new Champ(), { tagName: "INPUT", type: "checkbox" });
    c.click();
    activer(c);
    c.checked = false;
    p.tours(3);
    expect(c.checked).toBe(true);
    expect(c.recus).toEqual([true]);
  });

  it("oublie un champ disparu et une saisie trop ancienne", () => {
    const p = page();
    const parti = new Champ();
    p.choisir(parti, "b");
    parti.isConnected = false;
    const vieux = new Champ();
    p.choisir(vieux, "c");
    p.avancer(20_001);
    activer(vieux);
    p.tours(3);
    expect([...parti.recus, ...vieux.recus]).toEqual([]);
    expect(p.enAttente()).toBe(false);
  });

  it("est posé en tête de page, avant tout chargement, avec le nonce de sécurité", () => {
    const src = readFileSync("src/app/layout.tsx", "utf8");
    expect(src).toContain("<script nonce={nonce} dangerouslySetInnerHTML={{ __html: saisiePrecoceScript }} />");
    // Réception HACCP : le formulaire n'est recréé que pour reprendre un brouillon.
    expect(readFileSync("src/app/(app)/haccp/receptions/reception-form.tsx", "utf8")).not.toContain("`${ready}-");
  });
});
