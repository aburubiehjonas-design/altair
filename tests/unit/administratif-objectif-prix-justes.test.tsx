/** Accueil Administratif, objectif du mois et prix Pennylane : boutons et explications justes (audit 360°, C12-246 à C12-248). */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/administratif/admin-shell", () => ({
  ControlIcon: () => null,
  IconTile: () => null,
  StateBadge: () => null,
  linkButton: () => "",
}));
vi.mock("@/app/(app)/administratif/activity-ask", () => ({ ActivityAsk: () => null }));
vi.mock("@/app/(app)/administratif/objectif/actions", () => ({ goalToPlanningAction: async () => ({}) }));
vi.mock("@/app/(app)/administratif/objectif/mail-button", () => ({ OneClick: () => null }));
vi.mock("@/app/(app)/achats/prix/pennylane/actions", () => ({ createItemAction: "", linkLabelAction: "" }));

import { AFaire } from "@/app/(app)/administratif/parties";
import { Chiffres, Hours } from "@/app/(app)/administratif/objectif/parties";
import { AConfirmer } from "@/app/(app)/achats/prix/pennylane/parties";

const texte = (n: React.ReactNode) =>
  renderToStaticMarkup(n)
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/[\u00a0\u202f]/g, " ");
/** Données réduites à ce que la partie lit. */
const lu = <T,>(v: unknown) => v as T;

type APieces = Parameters<typeof AFaire>[0];
const accueil = (can: APieces["can"], ...pieces: object[]) =>
  renderToStaticMarkup(
    <AFaire
      est="e1"
      editable={false}
      can={can}
      activity={lu<APieces["activity"]>({})}
      todo={lu<APieces["todo"]>(
        pieces.map((p, i) => ({
          code: `p${i}`,
          label: "Contrôle gaz",
          detail: "détail",
          state: "manquant",
          source: "document",
          href: "/administratif/documents?piece=gaz#deposer",
          docs: [],
          ...p,
        })),
      )}
    />,
  );
const tout = { deposit: true, postings: true },
  rien = { deposit: false, postings: false };

it("accueil Administratif : les mêmes boutons que la page d'un contrôle", () => {
  expect(accueil(tout, {})).toContain('aria-label="Déposer : Contrôle gaz"');
  // Document qui expire bientôt : on le renouvelle, « Voir » ne disait pas quoi faire.
  expect(accueil(tout, { state: "verifier", docs: [{}] })).toContain('aria-label="Renouveler : Contrôle gaz"');
  // Registre jamais commencé : aucun fichier n'est à déposer.
  expect(accueil(tout, { href: "/administratif/securite?e=1#noter" })).toContain('aria-label="Ouvrir : Contrôle gaz"');
  // Sans le droit de déposer, une pièce absente n'a rien à ouvrir : la ligne reste, sans bouton.
  const lecteur = accueil(rien, {});
  expect(lecteur).toContain("Contrôle gaz");
  expect(lecteur).not.toContain("aria-label");
});

type O = Parameters<typeof Chiffres>[0]["o"];
const mois = (p: object) =>
  lu<O>({
    openDays: 24,
    previousAverage: null,
    maxPct: "33.0",
    wages: true,
    hourly: null,
    monthHours: null,
    canConvert: false,
    goal: {},
    week: Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${String(7 + i).padStart(2, "0")}` })),
    weekHours: [],
    ...p,
  });
const but = lu<Parameters<typeof Chiffres>[0]["g"]>({
  ttc: "48000.00",
  covers: null,
  average: null,
  source: "administratif",
});

it("objectif : la vraie raison d'un budget d'heures absent", () => {
  const chiffres = (o: O) => texte(<Chiffres o={o} g={but} month="2026-12" payroll />);
  expect(chiffres(mois({}))).toContain("Montant et heures : ventes à importer");
  expect(chiffres(mois({}))).not.toContain("À fixer dans RH");
  expect(chiffres(mois({ maxPct: null }))).toContain("À fixer dans RH › Objectifs");
  const heures = (o: O) => texte(<Hours o={o} estId="e1" plan={false} team={false} />);
  expect(heures(mois({}))).toContain("Il faut des ventes importées");
  expect(heures(mois({}))).not.toContain("contrat avec salaire");
  expect(heures(mois({ canConvert: true }))).toContain(
    "Il faut un contrat avec salaire et le taux de charges patronales.",
  );
});

it("prix Pennylane : « Tout est relié » seulement si des lignes le sont", () => {
  const page = (linkedLines: number) =>
    texte(<AConfirmer est="e1" canEdit review={{ invoices: 3, linkedLines, toConfirm: [], items: [], latest: [] }} />);
  expect(page(12)).toContain("Tout est relié");
  expect(page(0)).toContain("Aucune ligne de produit");
  expect(page(0)).not.toContain("est reliée à un article");
});
