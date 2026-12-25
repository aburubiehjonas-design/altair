import { requirePage } from "@/lib/auth/session";
import type { Metadata } from "next";
import { BackLink } from "@/components/team/my-space/back-link";
import { TeamDirectoryScreen } from "@/components/team/my-space/team-directory-screen";

export const metadata: Metadata = { title: "Mes collègues" };

/** Mon espace › L'équipe › collègues (audit RH RHP-07, v0.598). */
export default async function MySpaceDirectory({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  await requirePage("self.view");
  const { q } = await searchParams;
  return (
    <>
      <BackLink href="/mon-planning/equipe">L&apos;équipe</BackLink>
      <TeamDirectoryScreen q={typeof q === "string" ? q : ""} base="/mon-planning/equipe/annuaire" />
    </>
  );
}
