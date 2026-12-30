import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * C01-015 (audit 360° du 23/12) : après une coupure ou un double toucher, un enregistrement HACCP n'est créé qu'une fois.
 * Le formulaire joint une clé (`uneFois`) ET l'action la lit (`uneSeuleFois`) : l'un sans l'autre ne protège rien.
 */
const DIR = "src/app/(app)/haccp";
const files = readdirSync(DIR, { recursive: true }).map(String);
const read = (f: string) => readFileSync(join(DIR, f), "utf8");
const actions = files.filter((f) => /actions\.ts$/.test(f)).map(read);
const screens = files.filter((f) => /\.tsx?$/.test(f) && !/actions\.ts$/.test(f)).map(read);

const CREATIONS = [
  "addTracePhotosAction",
  "saveEquipmentAction",
  "addStarterEquipmentAction",
  "startCoolingAction",
  "addThermometerAction",
  "addHygieneProofAction",
  "recordLabVisitAction",
  "recordVisitAction",
  "recordDishCheckAction",
  "reportCorrectiveActionAction",
  "printLabelAction",
  // Tour 166 (C01-612, C01-613) : « existe déjà » après une coupure, règles signées deux fois, clé de sonde perdue.
  "saveZoneAction",
  "saveCleaningTaskAction",
  "saveChecklistTemplateAction",
  "saveCoolingMethodAction",
  "signHygieneRulesAction",
  "createSensorAction",
];

describe("HACCP : un envoi, un enregistrement", () => {
  it.each(CREATIONS)("%s porte la clé d'envoi des deux côtés", (name) => {
    const src = actions.find((s) => s.includes(`export async function ${name}(`))!;
    const start = src.indexOf(`export async function ${name}(`);
    const body = src.slice(start, src.indexOf("\n}\n", start));
    expect(body).toMatch(/uneSeuleFois\(f, |runUneFois\(f, /);
    const forms = screens.filter((s) =>
      new RegExp(`(sansCoupure\\([^)]*|useActionGardee\\(|action=\\{)${name}\\b`).test(s),
    );
    expect(forms.length).toBeGreaterThan(0);
    for (const s of forms)
      expect(
        new RegExp(`(sansCoupure|useActionGardee)\\([^)]*${name}, \\{ uneFois: true[^}]*\\}[,)]`).test(s) ||
          // L'attribut `uneFois` est dans la même balise ouvrante que l'action, avant ou après elle.
          s.split("<ActionForm").some((b) => {
            const balise = b.split(/(?<!=)>\n/)[0]!;
            return balise.includes(`action={${name}}`) && /\buneFois\b/.test(balise);
          }),
      ).toBe(true);
  });
});
