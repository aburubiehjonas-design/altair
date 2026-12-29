import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (o) => ({ ...(await o<object>()), useRouter: () => ({ refresh: () => {} }) }));

import { MembersCard } from "@/app/(app)/administration/members";
import { ArchiveStep } from "@/components/admin/archive-step";
import { ReserveAuRestaurant } from "@/components/admin/reserve-au-restaurant";
import { ASSISTANCE_BLOCKED } from "@/lib/services/core/assistance-guard";

/** C07-192 : en assistance, ces gestes sont refusés par le serveur ; les pages le disent au lieu de les proposer. */
describe("Réglages pendant une assistance ALTAIR", () => {
  const page = (assistance: boolean) =>
    renderToStaticMarkup(
      <ReserveAuRestaurant assistance={assistance}>
        <button>Enregistrer</button>
      </ReserveAuRestaurant>,
    );
  it("éteint les gestes réservés et dit pourquoi, sans rien changer pour le restaurant", () => {
    expect(page(false)).toBe("<button>Enregistrer</button>");
    expect(page(true)).toMatch(/<fieldset[^>]* disabled="".*Enregistrer/);
    expect(page(true)).toContain(ASSISTANCE_BLOCKED.split(" :")[0]);
  });

  it("sans le droit de voir l'équipe : pas de lien vers les fiches (C07-243)", () => {
    const carte = (team: boolean) =>
      renderToStaticMarkup(
        <MembersCard members={[]} ests={[]} packs={["rh"]} isOwner restricted={false} team={team} />,
      );
    expect(carte(true)).toContain("Ouvrir l&#x27;Équipe");
    expect(carte(false)).not.toContain("Ouvrir l&#x27;Équipe");
  });

  it("n'invite personne et ne propose pas l'archive", () => {
    const membres = (assistance: boolean) =>
      renderToStaticMarkup(
        <MembersCard members={[]} ests={[]} packs={["haccp"]} isOwner restricted={false} assistance={assistance} />,
      );
    expect(membres(false)).toContain("data-invite-open");
    expect(membres(true)).not.toContain("data-invite-open");
    expect(membres(true)).toContain("data-assistance-blocked");
    const archive = (assistance: boolean) =>
      renderToStaticMarkup(<ArchiveStep archivedAt={null} assistance={assistance} />);
    expect(archive(false)).toContain("/administration/donnees/export");
    expect(archive(true)).not.toContain("/administration/donnees/export");
    expect(archive(true)).toContain("data-archive-reservee");
  });
});
