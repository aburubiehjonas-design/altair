import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Chantier HACCP du 23/12 : une coupure de réseau pendant un envoi ne fait plus perdre la saisie (page d'erreur).
 * Chaque formulaire HACCP passe son action par `sansCoupure`, sauf ceux qui gardent déjà la saisie sur l'appareil
 * (file hors ligne : nettoyage, bandeau d'envoi).
 */
const ROOT = "src/app/(app)/haccp";
const OWN_FALLBACK = new Set(["offline-sync.tsx", "nettoyage/cleaning-form.tsx"]);
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = path.join(d, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".tsx") ? [p] : [];
  });

describe("HACCP : saisie gardée en cas de coupure de réseau", () => {
  it("chaque useActionState passe par sansCoupure", () => {
    const bad: string[] = [];
    for (const f of walk(ROOT)) {
      const rel = path.relative(ROOT, f).split(path.sep).join("/");
      if (OWN_FALLBACK.has(rel)) continue;
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/useActionState\(\s*([^\s,(]+)/g))
        if (m[1] !== "sansCoupure") bad.push(`${rel}: ${m[1]}`);
    }
    expect(bad).toEqual([]);
  });
  it("bon de passage nuisibles signé par lien public : constat et signature gardés, une seule signature", () => {
    const form = readFileSync("src/app/nuisibles/[jeton]/form.tsx", "utf8");
    expect(form).toMatch(
      /sansCoupure\(\(p: TechState, f: FormData\) => avecDelai\(signVisitAction\(token, p, f\), 20_000\), \{ uneFois: true \}\)/,
    );
    expect(form).toContain("onSubmit={submit}");
    // « Aucune activité » : la liste des nuisibles ne part pas, elle ne peut pas contredire le constat (C01-041).
    expect(form).toContain('disabled={activity === "aucune"}');
    // Sans compte ni organisation, la clé d'envoi ne protège pas : `signVisit` reconnaît la même signature renvoyée.
    expect(readFileSync("src/lib/services/haccp/pest-control.ts", "utf8")).toContain("alreadySigned(token, ");
  });
  it("durées de conservation : l'envoi ligne par ligne est protégé", () => {
    expect(readFileSync(`${ROOT}/etiquettes/conservation/shelf-row.tsx`, "utf8")).toContain(
      "sansCoupure(saveShelfLifeAction)",
    );
  });
  it("Wi-Fi sans Internet : tournée, nettoyage et saisies gardées partent avec un délai (tour 11)", () => {
    const sync = readFileSync(`${ROOT}/offline-sync.tsx`, "utf8");
    for (const a of ["recordCleaningAction", "syncOfflineHaccpAction", "syncOfflineReadingsAction"])
      expect(sync).toMatch(new RegExp(String.raw`(?:avecDelai\(|enFond\(\s*\(\) =>)\s*${a}\(`));
    expect(readFileSync(`${ROOT}/round-form.tsx`, "utf8")).toMatch(/avecDelai\(\s*submitRoundAction\(/);
    for (const [f, a] of [
      ["huiles/oil-form.tsx", "recordOilAction"],
      ["refroidissement/cooling-forms.tsx", "coolingMeasureAction"],
    ]) {
      const src = readFileSync(`${ROOT}/${f}`, "utf8");
      expect(src).toMatch(new RegExp(String.raw`(?:avecDelai\(|enFond\(\s*\(\) =>)\s*${a}\(`));
      expect(src).toContain('fd.set("clientRef", clientRef)');
    }
  });
  it("C01-089 : appareil hors ligne, un écran qui garde la saisie n'est pas arrêté avant par useKeptSubmit", () => {
    const bad: string[] = [];
    for (const f of walk(ROOT)) {
      const src = readFileSync(f, "utf8");
      // Chaque action qui appelle `keep()` sans réseau est envoyée par le premier `useKeptSubmit` qui la suit.
      for (const m of src.matchAll(/if \(isOffline\(\)\) return keep\(\);/g)) {
        const next = /useKeptSubmit\([^)]*\)/.exec(src.slice(m.index))?.[0];
        if (!next?.includes("offline: true")) bad.push(`${path.relative(ROOT, f)}: ${next}`);
      }
    }
    expect(bad).toEqual([]);
    expect(readFileSync(`${ROOT}/huiles/oil-form.tsx`, "utf8")).toContain("isOffline()) return keep()");
  });
  it("listes de contrôle et « C'est fait » de l'accueil : même délai, sans attendre la requête en suspens (v0.896)", () => {
    const list = readFileSync(`${ROOT}/checklists/fill-form.tsx`, "utf8");
    expect(list).toMatch(/avecDelai\(\s*submitChecklistAction\(/);
    expect(list).toContain("useEnvoiGarde(");
    expect(list).toContain('name="clientRef"');
    expect(readFileSync(`${ROOT}/offline-sync.tsx`, "utf8")).not.toContain("useActionState(");
  });
  it("C12-278 : un envoi en ligne efface l'ancien « Pas de réseau », sinon le refus du serveur reste caché", () => {
    const list = readFileSync(`${ROOT}/checklists/fill-form.tsx`, "utf8");
    const envoi = list.slice(list.indexOf("const actionSubmit"), list.indexOf("return keptSubmit(e)"));
    expect(envoi).toContain("setOfflineMsg(null)");
  });
  it("C01-311 : une création faite en cuisine n'attend pas plusieurs minutes un Wi-Fi sans Internet", () => {
    for (const [f, a] of [
      ["alerte/forms.tsx", "supplierRecallAction"],
      ["alerte/forms.tsx", "tiacAction"],
      ["thermometres/thermo-forms.tsx", "checkThermometerAction"],
      ["refroidissement/cooling-forms.tsx", "startCoolingAction"],
      ["temperatures-produit/product-temp-forms.tsx", "startProductTempAction"],
      ["tracabilite/photo-picker.tsx", "addTracePhotosAction"],
    ])
      expect(readFileSync(`${ROOT}/${f}`, "utf8"), a).toMatch(
        new RegExp(
          String.raw`useEnvoiGarde\(\s*sansCoupure\(${a}, \{ uneFois: true, attente: haccpWait \}\),\s*idle,?\s*\)`,
        ),
      );
  });
  it("C01-322 : la température de fin renvoyée après une coupure garde sa clé et l'heure de sa mesure", () => {
    const src = readFileSync(`${ROOT}/temperatures-produit/product-temp-forms.tsx`, "utf8");
    expect(src).toMatch(/sansCoupure\(envoyer, \{ uneFois: true, attente: haccpWait \}\)/);
    expect(src).toContain('f.set("age"');
    const actions = readFileSync(`${ROOT}/actions.ts`, "utf8");
    const finish = actions.slice(actions.indexOf("export async function finishProductTempAction")).split("\n}\n")[0]!;
    expect(finish).toContain('runUneFois(f, "haccp.record"');
    expect(finish).toContain('photoTakenAt(f.get("age"), new Date())');
  });
});
