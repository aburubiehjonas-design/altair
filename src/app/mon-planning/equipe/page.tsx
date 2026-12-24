import { requirePage } from "@/lib/auth/session";
import type { Metadata } from "next";
import Link from "next/link";
import { TeamPlanningScreen } from "@/components/team/my-space/team-planning-screen";

export const metadata: Metadata = { title: "L'équipe" };

/** Mon espace › L'équipe (audit RH RHP-07, v0.598) : planning publié de l'équipe (jour, semaine) et annuaire. */
export default async function MySpaceTeam({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePage("self.view");
  const sp = await searchParams;
  return (
    <>
      <TeamPlanningScreen
        sp={{ ...sp, vue: sp.vue === "jour" ? "jour" : "semaine" }}
        base="/mon-planning/equipe"
        signHref="/mon-planning/documents"
        title="L'équipe"
        description="Le planning publié de votre équipe, au jour ou à la semaine."
      />
      <p className="mt-4 text-sm">
        <Link
          href="/mon-planning/equipe/annuaire"
          className="inline-flex min-h-11 items-center font-medium text-accent"
          data-team-directory-link
        >
          Les collègues de l&apos;établissement
        </Link>
      </p>
    </>
  );
}
