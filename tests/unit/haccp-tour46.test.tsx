/** Tour 46 : durée de plus de 90 jours expliquée (C01-284), et un vrai test pour d'anciennes corrections qui n'en avaient pas. */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { lirePage } from "../lire-page";
import { donneesReception, temperaturesDeDepart } from "@/app/(app)/haccp/receptions/reception-form-envoi";
import { str } from "@/app/(app)/haccp/champ";
import { OpenedCard } from "@/app/(app)/haccp/opened-card";
import { NowCard } from "@/app/(app)/haccp/now-card";
import { MAX_LABEL_DAYS, joursSaisis, labelDlc } from "@/lib/haccp/kitchen-labels";
import { taskState, type NowTask } from "@/lib/haccp/now";
import type { HaccpNow } from "@/lib/services/haccp/haccp-now";
import { sensorSchema } from "@/lib/services/haccp/haccp-sensors";
import { CLOSE_REASONS, closeReasonLabel } from "@/lib/services/haccp/stock-expiry";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/haccp/actions", () => ({}));
vi.mock("@/app/(app)/haccp/offline-sync", () => ({ NowCleaningButton: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/haccp" }));

const read = (p: string) => readFileSync(`src/app/(app)/haccp/${p}`, "utf8");

describe("étiquettes", () => {
  it("C01-284 : la durée maximale est dite, et « 120 » ne devient plus « 12 »", () => {
    const jour = { kind: "production" as const, day: "2026-12-26" };
    expect(labelDlc({ ...jour, days: MAX_LABEL_DAYS })?.dlc).toBe("2027-03-26");
    expect(labelDlc({ ...jour, days: MAX_LABEL_DAYS + 1 })).toBeNull();
    const f = lirePage("src/app/(app)/haccp/etiquettes/label-form.tsx");
    expect(f).toContain("n > MAX_LABEL_DAYS");
    expect(f).toContain("setDays(joursSaisis(e.target.value))");
    expect(joursSaisis("120")).toBe("120");
  });
  it("C01-287 : « 3,5 » n'est plus lu 35 jours, et les chiffres arabes sont compris", () => {
    expect(joursSaisis("3,5")).toBe("3,5");
    expect(labelDlc({ kind: "production", day: "2026-12-26", days: Number(joursSaisis("3.5")) })).toBeNull();
    expect(joursSaisis("٣")).toBe("3");
    expect(joursSaisis("3 j")).toBe("3");
  });
  it("C01-285 : dans les durées de conservation, « 120 » n'est plus enregistré « 12 »", () => {
    expect(read("etiquettes/conservation/shelf-row.tsx")).toContain("maxLength={3}");
  });
  it("C01-137 : la date affichée suit le jour choisi", () => {
    expect(labelDlc({ kind: "production", day: "2026-12-25", days: 3 })?.dlc).toBe("2026-12-28");
    expect(lirePage("src/app/(app)/haccp/etiquettes/label-form.tsx")).toContain("day: day || today,");
  });
});

it("C01-140 : un problème écrit puis abandonné ne part pas avec une livraison conforme", () => {
  const saisie = {
    establishmentId: "e",
    supplier: "nom:Primeur fictif",
    newSupplier: "",
    deliveryNote: "",
    goods: ["frais" as const],
    declared: true,
    nonConform: false,
    tooHot: false,
    autoProblem: "",
    problem: "Carton ouvert",
    decision: "refuse",
    correctiveAction: "Rendu au livreur",
    comment: "",
    temps: temperaturesDeDepart(null),
    extras: [],
    initial: null,
    correctionReason: "",
  };
  expect(JSON.parse(donneesReception(saisie))).toMatchObject({
    supplierName: "Primeur fictif",
    problem: "",
    decision: "accepte",
    correctiveAction: "",
  });
  expect(JSON.parse(donneesReception({ ...saisie, declared: false, nonConform: true }))).toMatchObject({
    problem: "Carton ouvert",
    decision: "refuse",
    correctiveAction: "Rendu au livreur",
  });
});

it("C01-145 : chaque motif de clôture d'un lot a son libellé", () => {
  for (const c of CLOSE_REASONS) expect(closeReasonLabel(c.code)).toBe(c.label);
  expect(lirePage("src/app/(app)/haccp/tracabilite/lot/page.tsx")).toContain("closeReasonLabel(x.closedReason)");
});

describe("accueil HACCP", () => {
  it("C01-133 : les tâches repliées ne sont pas dites « plus tard » quand elles sont en retard", () => {
    const tache = (i: number): NowTask => ({
      key: `t${i}`,
      kind: "releve",
      title: `Relevé ${i}`,
      detail: null,
      dueBy: "10:00",
      state: "en_retard",
      href: "/haccp/temperatures",
      why: { why: "", ifWrong: { label: "Si c'est mauvais", steps: [] } },
    });
    const now = {
      open: true,
      nowHHMM: "12:00",
      tasks: [1, 2, 3, 4, 5, 6, 7].map(tache),
      late: 7,
      settings: {},
      doneToday: 0,
    } as unknown as HaccpNow;
    const html = renderToStaticMarkup(<NowCard now={now} establishmentId="e" canRecord />);
    expect(html).toContain("2 autres tâches");
    expect(html).not.toMatch(/plus tard/i);
  });
  it("C01-134 : la tablette de la cuisine montre les produits à jeter", () => {
    const html = renderToStaticMarkup(
      <OpenedCard
        query="?e=x"
        opened={[
          {
            id: "1",
            productLabel: "Crème fictive",
            productionName: null,
            usage: "decongelation",
            dlc: "2026-12-25",
            lotNumber: "L1",
            takenAt: new Date("2026-12-24T10:00:00Z"),
            status: "depassee",
          },
        ]}
      />,
    );
    expect(html).toContain("Crème fictive");
    expect(html).toContain("DLC dépassée");
    for (const p of ["tablet-home.tsx", "page.tsx"]) expect(read(p)).toContain("<OpenedCard opened={opened}");
  });
});

it("C01-136 : une liste du soir reste en retard après minuit", () => {
  expect(taskState("23:30", "00:30")).toBe("en_retard");
  expect(taskState("23:30", "22:00")).toBe("plus_tard");
  expect(read("checklists/page.tsx")).toContain("haccpNow(s.ctx, est.id)");
});

it("C01-143, 144, 131 : import réussi, sonde muette depuis toujours et plan à traiter sont dits", () => {
  // Un fichier « déjà importé » reste dans la liste : seule l'attente d'un envoi retire le message de réussite.
  expect(read("importer/import-form.tsx")).toContain("const done = !busy && toSave.length === 0;");
  expect(read("sondes/page.tsx")).toMatch(/!x\.lastSeenAt \? \(\s*<Badge tone="warning">En attente de mesure/);
  expect(read("pms/page.tsx")).toContain('plan.counts.manquant ? "compléter" : "traiter"');
});

it("C01-286 : un retour à la ligne compte pour un caractère, comme dans le champ", () => {
  const f = new FormData();
  f.set("comment", "Une\r\ndeux");
  expect(str(f, "comment")).toBe("Une\ndeux");
  expect(str(f, "absent")).toBe("");
});

it("C01-288 : l'intervalle d'une sonde mal tapé est refusé en français", () => {
  const sonde = { equipmentId: "11111111-1111-4111-8111-111111111111", name: "Sonde fictive" };
  for (const keepEveryMinutes of ["abc", "15,5", "15.5", "0", "241"])
    expect(sensorSchema.safeParse({ ...sonde, keepEveryMinutes }).error?.issues.map((i) => i.message)).toEqual([
      "Intervalle : nombre entier de minutes, de 1 à 240",
    ]);
  expect(sensorSchema.parse({ ...sonde, keepEveryMinutes: "15" }).keepEveryMinutes).toBe(15);
});
