import { existsSync, globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Réponse perdue sur un réseau faible (C12-396) : la personne renvoie la même saisie. L'envoi unique ne marche que si l'écran
 * joint la clé (`uneFois`) ET si l'action la lit (`uneSeuleFois`) : l'un sans l'autre enregistre deux fois sans rien dire.
 */
const lire = (f: string) => readFileSync(f, "utf8");

/** Actions d'un fichier qui lisent la clé, directement ou par une fonction du même fichier. */
function actionsUniques(code: string): string[] {
  const blocs = code.split(/\n(?=export |async function |function |const \w+ = )/);
  const nom = (b: string) => /^(?:export )?(?:async )?(?:function|const) (\w+)/.exec(b)?.[1];
  const uniques = new Set<string>();
  for (let passe = 0; passe < 3; passe++)
    for (const b of blocs) {
      const n = nom(b);
      if (n && (/\buneSeuleFois(<\w+>)?\(/.test(b) || [...uniques].some((u) => u !== n && b.includes(` ${u}(`))))
        uniques.add(n);
    }
  return blocs.filter((b) => b.startsWith("export ") && uniques.has(nom(b) ?? "")).map((b) => nom(b)!);
}

/** Fichier visé par un import de l'écran. */
function cible(depuis: string, module: string): string | null {
  const base = module.startsWith("@/")
    ? path.join("src", module.slice(2))
    : module.startsWith(".")
      ? path.join(path.dirname(depuis), module)
      : null;
  return base ? ([".ts", ".tsx"].map((x) => base + x).find((f) => existsSync(f)) ?? null) : null;
}

/** Vrai si un des gestes de cet écran envoie l'action sans la clé. */
function sansCle(code: string, action: string): boolean {
  const formulaires = [...code.matchAll(new RegExp(`action=\\{${action}\\}`, "g"))].map((m) => {
    const debut = code.lastIndexOf("<", m.index);
    const fin = code.indexOf("</ActionForm>", m.index);
    return code.slice(debut, fin < 0 ? undefined : fin);
  });
  return formulaires.length ? formulaires.some((f) => !/\buneFois\b/.test(f)) : !/\buneFois\b/.test(code);
}

/** L'action passe par un composant qui joint la clé, ou la refaire ne change rien. */
const AUTREMENT: Record<string, string | null> = {
  recordLossAction: "src/app/(app)/stocks/loss-forms.tsx",
  addPestDocAction: "src/components/haccp/doc-strip.tsx",
  addLabDocAction: "src/components/haccp/doc-strip.tsx",
  saveStepAction: "src/app/(app)/administratif/ventes/edit-dialog.tsx",
  saveQuestionAction: "src/app/(app)/administratif/ventes/edit-dialog.tsx",
  mailPdfAction: "src/app/(app)/administratif/objectif/mail-button.tsx",
  // Remettre une ligne, noter un retour, corriger un équipement : le second envoi écrit la même chose au même endroit.
  restoreEntryAction: null,
  returnGearAction: null,
  updateDeviceAction: null,
};

const fichiersActions = globSync("src/app/**/*.ts").filter((f) => /^"use server"/m.test(lire(f)));
const ecrans = globSync("src/{app,components}/**/*.{ts,tsx}").filter((f) => !fichiersActions.includes(f));

describe("Envoi unique, des deux côtés", () => {
  it("les écrans repérés par la mesure du 30/12 lisent la clé", () => {
    const attendues: Record<string, string[]> = {
      "equipe/space-actions.ts": ["grantAccessAction", "uploadFileAction", "mailFileAction"],
      "equipe/fiche-actions.ts": ["generateDocumentAction"],
      "rh/bulletins/actions.ts": ["uploadPayslipBatchAction"],
      "rh/controle/actions.ts": ["createRhShareAction"],
      "planning/signatures/actions.ts": ["sendForSignatureAction", "sendLeaverSheetAction"],
      "haccp/controleur/actions.ts": ["createHaccpShareAction"],
      "haccp/laboratoire/actions.ts": ["saveLabContractAction", "addLabDocAction", "recordLabVisitAction"],
      "haccp/nuisibles/actions.ts": ["saveContractAction", "addPestDocAction", "recordVisitAction"],
      "haccp/personnel/actions.ts": ["signHygieneRulesAction"],
      "haccp/pms/actions.ts": ["validatePmsAction"],
      "haccp/auto-actions.ts": ["createSensorAction"],
      "administration/member-actions.ts": ["inviteMemberAction", "resendInviteAction", "resetLinkAction"],
      "ialtair/actions.ts": ["demanderAction"],
      "stocks/inventaires/importer/actions.ts": ["applyInventoryImportAction"],
      "fournisseurs/[id]/tarifs/actions.ts": ["applyPriceListAction"],
      "rh/transports/actions.ts": ["addPassAction"],
      "maintenance/actions.ts": ["recordInterventionAction"],
    };
    for (const [f, noms] of Object.entries(attendues))
      expect(actionsUniques(lire(`src/app/(app)/${f}`)), f).toEqual(expect.arrayContaining(noms));
  });

  it("toute action qui lit la clé la reçoit de chaque écran", () => {
    expect(
      sansCle("<ActionForm action={a} submit='x'></ActionForm><ActionForm uneFois action={b}></ActionForm>", "a"),
    ).toBe(true);
    const oublis: string[] = [];
    let vus = 0;
    const uniques = new Map(fichiersActions.map((f) => [f, actionsUniques(lire(f))]));
    for (const e of ecrans) {
      const code = lire(e);
      for (const m of code.matchAll(/import \{([^}]*)\} from "([^"]+)"/g)) {
        const f = cible(e, m[2]!);
        const noms = f ? (uniques.get(f) ?? []) : [];
        for (const brut of m[1]!.split(",")) {
          const n = brut.trim().split(/\s+as\s+/);
          if (!n[0] || !noms.includes(n[0])) continue;
          vus++;
          if (!(n[0] in AUTREMENT) && !/\bCLE_ENVOI\b/.test(code) && sansCle(code, n.at(-1)!))
            oublis.push(`${e} : ${n[0]}`);
        }
      }
    }
    expect(vus).toBeGreaterThan(80);
    expect(oublis).toEqual([]);
    for (const relais of Object.values(AUTREMENT)) if (relais) expect(lire(relais), relais).toMatch(/uneFois: true/);
  });
});
