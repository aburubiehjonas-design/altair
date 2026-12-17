import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { listMembers } from "@/lib/services/account/members";
import { listEstablishments } from "@/lib/services/account/structure";
import { normalizePacks } from "@/lib/modules/packs";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { MembersCard } from "../members";

export const metadata: Metadata = { title: "Équipe et accès" };

/** Équipe et accès (audit Réglages RG-10 et RG-12, lot 2, 17/12/2026) : les membres ont leur page, sortie d'Administration. */
export default async function MembersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("members.manage");
  const removed = (await searchParams).supprime === "1";
  const [members, ests] = await Promise.all([listMembers(s.ctx), listEstablishments(s.ctx)]);
  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title="Équipe et accès"
        description="Qui peut se connecter à ALTAIR, à quels modules et à quels restaurants."
      />
      {removed && (
        <div className="mb-4">
          <Alert tone="success" title="Membre supprimé." />
        </div>
      )}
      <Card data-members>
        <CardTitle hint="Les droits changent dès la prochaine page de la personne.">
          {members.length === 1 ? "1 membre" : `${members.length} membres`}
        </CardTitle>
        <MembersCard
          members={members}
          packs={normalizePacks(s.org.modulePacks)}
          ests={ests.map(({ e }) => ({ id: e.id, name: e.name }))}
          isOwner={s.ctx.role === "owner"}
          restricted={s.ctx.establishmentIds !== null}
        />
      </Card>
    </>
  );
}
