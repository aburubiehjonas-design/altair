/** Audit 360°, chantier 05, tour 36 : pages Administratif plus claires, sans rien retirer. Données fictives. */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActivityAsk } from "@/app/(app)/administratif/activity-ask";
import { MailOff } from "@/app/(app)/administratif/mail-off";
import { EditDocument } from "@/app/(app)/administratif/documents/edit-document";
import { ActivityForm } from "@/app/(app)/administratif/controles/activity-form";
import { GapChart, NoSales } from "@/app/(app)/administratif/objectif/parts";
import { SheetForm, type SheetDraft } from "@/app/(app)/administratif/postes/sheet-form";
import { SettingsForm } from "@/app/(app)/administratif/ventes/qcm/settings-form";
import { ACTIVITY_QUESTIONS, type Activity } from "@/lib/administratif/catalogue";
import { SHEET_SECTIONS } from "@/lib/administratif/job-sheets";

vi.mock("@/app/(app)/administratif/controles/actions", () => ({ saveActivityAction: vi.fn() }));
vi.mock("@/app/(app)/administratif/documents/actions", () => ({ editDocumentAction: vi.fn() }));
vi.mock("@/app/(app)/administratif/ventes/actions", () => ({ saveQuizAction: vi.fn() }));
vi.mock("@/app/(app)/administratif/postes/actions", () => ({ saveSheetAction: vi.fn() }));
vi.mock("@/app/(app)/administratif/admin-shell", () => ({ AdminShell: () => null }));

const sheet = (sections: SheetDraft["sections"]) =>
  renderToStaticMarkup(
    <SheetForm
      draft={{ id: null, title: "", team: "Salle", positions: [], mission: "", sections, pdfName: null }}
      mode="ecrire"
      establishmentId="e"
      teams={["Salle"]}
      positions={[]}
    />,
  );

describe("Administratif, tour 36", () => {
  it("fiche de poste : une case vide est courte et montre un exemple, une case remplie montre tout son texte", () => {
    const empty = sheet({});
    expect(empty.match(/<textarea[^>]*rows="2"/g)).toHaveLength(SHEET_SECTIONS.length + 1);
    expect(empty.match(/placeholder="Ex\. : /g)).toHaveLength(SHEET_SECTIONS.length);
    const tasks = ["Un", "Deux", "Trois", "Quatre", "Cinq", "Six", "Sept"];
    expect(sheet({ avant: tasks })).toMatch(/<textarea[^>]*name="avant"[^>]*rows="7"/);
  });
  it("Mon activité : repliée, elle dit combien de réponses manquent ; complète, elle propose de modifier", () => {
    const flags = (v: boolean | null) =>
      Object.fromEntries(ACTIVITY_QUESTIONS.map((q) => [q.flag, v])) as unknown as Activity;
    const form = (activity: Activity) =>
      renderToStaticMarkup(
        <ActivityForm establishmentId="e" kind="brasserie" activity={activity} editable kindEditable />,
      );
    const todo = form(flags(null));
    expect(todo).not.toMatch(/<details[^>]* open/);
    expect(todo).toContain(`${ACTIVITY_QUESTIONS.length} réponses à donner`);
    expect(todo).toContain("Répondre");
    expect(form(flags(true))).toContain("Modifier");
    expect(form(flags(true))).not.toContain("à donner");
  });
  it("écart à l'objectif : toutes les barres partent de la même ligne, même quand un libellé passe à la ligne", () => {
    const chart = (label: string) =>
      renderToStaticMarkup(
        <GapChart
          label="Écart"
          rows={[
            { label, gap: "10.00" },
            { label: "30", gap: "-5.00" },
          ]}
        />,
      );
    expect(chart("16 au 22").match(/h-9 sm:h-auto/g)).toHaveLength(2);
    expect(chart("Lun")).not.toContain("h-9 sm:h-auto");
  });
  it("restaurant tout neuf : la liste mène aux questions sur l'activité, déjà ouvertes, et se tait une fois répondu", () => {
    const flags = (v: boolean | null) =>
      Object.fromEntries(ACTIVITY_QUESTIONS.map((q) => [q.flag, v])) as unknown as Activity;
    const ask = (activity: Activity, editable = true) =>
      renderToStaticMarkup(<ActivityAsk activity={activity} est="e1" editable={editable} />);
    expect(ask(flags(null))).toContain("5 réponses à donner");
    expect(ask(flags(null))).toContain("/administratif/controles?e=e1&amp;activite=1");
    expect(ask({ ...flags(true), terrace: null })).toContain("(terrasse)");
    expect(ask(flags(false))).toBe("");
    expect(ask(flags(null), false)).toBe("");
    const form = (open: boolean) =>
      renderToStaticMarkup(
        <ActivityForm establishmentId="e" kind="bar" activity={flags(null)} editable kindEditable open={open} />,
      );
    expect(form(true)).toMatch(/<details[^>]* open/);
    expect(form(false)).not.toMatch(/<details[^>]* open/);
  });
  it("QCM sans aucun salarié : pas de bouton qui refuse toujours, mais l'arrêt reste possible", () => {
    const form = (enabled: boolean, positions: { position: string; count: number }[], hire = true) =>
      renderToStaticMarkup(
        <SettingsForm
          establishmentId="e1"
          enabled={enabled}
          initial={{ size: 10, days: [1], positions: [] }}
          positions={positions}
          manage
          hire={hire}
        />,
      );
    expect(form(false, [])).not.toContain("Activer le QCM");
    expect(form(false, [])).toContain("/equipe/nouveau?e=e1");
    expect(form(false, [], false)).not.toContain("/equipe/nouveau");
    expect(form(true, [])).toContain("Arrêter");
    expect(form(false, [{ position: "Serveur", count: 1 }])).toContain("Activer le QCM");
  });
  it("période sans vente : une caisse déjà reliée n'est plus « à relier », ses dernières ventes sont à un geste (C05-133)", () => {
    const none = (last: { through: string; href: string } | null, can = true) =>
      renderToStaticMarkup(<NoSales last={last} canConnect={can} />);
    expect(none(null)).toContain("Reliez votre caisse");
    const late = none({ through: "2026-12-24", href: "/administratif/objectif/semaine?e=e1&jour=2026-12-24" });
    expect(late).not.toContain("Reliez votre caisse");
    expect(late).toContain("jeudi 24 décembre 2026");
    expect(late).toContain("jour=2026-12-24");
    // Sans le droit de relier un compte, Connexions ne montre rien d'utile : pas de lien (C05-134).
    expect(none(null, false)).not.toContain("/administration/connexions");
    expect(none(null, false)).toContain("propriétaire du compte");
    const off = (can: boolean) => renderToStaticMarkup(<MailOff can={can}>La note part par e-mail.</MailOff>);
    expect(off(true)).toContain("/administration/connexions");
    expect(off(false)).not.toContain("/administration/connexions");
    expect(off(false)).toContain("propriétaire du compte");
  });
  it("document affiché à deux endroits : chaque champ garde son propre libellé, le bouton nomme le document", () => {
    const d = {
      id: "d1",
      title: "Bail",
      party: null,
      reference: null,
      issuedOn: null,
      expiresOn: null,
      noticeOn: null,
      reminderDays: 30,
      annualCost: null,
      notes: null,
    };
    const html = renderToStaticMarkup(
      <>
        <EditDocument d={d} est="e1" start />
        <EditDocument d={d} est="e1" start />
      </>,
    );
    const ids = [...html.matchAll(/<(?:input|textarea)[^>]* id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(18);
    expect(new Set(ids).size).toBe(18);
    for (const id of ids) expect(html).toContain(`for="${id}"`);
    expect(html).toContain('aria-label="Enregistrer : Bail"');
    expect(html).toContain('aria-label="Modifier : Bail"');
  });
  it("contraste élevé : les barres restent dessinées et le choix en cours est entouré", () => {
    const html = renderToStaticMarkup(<GapChart label="Écart" rows={[{ label: "Lun", gap: "10.00" }]} />);
    expect(html).toContain("data-barre");
    const css = readFileSync("src/app/globals.css", "utf8");
    const forced = css.slice(css.indexOf("@media (forced-colors: active)")).split("\n}")[0];
    expect(forced).toContain("[data-barre]");
    expect(forced).toContain("[aria-current]");
  });
});
