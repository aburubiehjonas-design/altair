import { requirePage } from "@/lib/auth/session";
import type { Metadata } from "next";
import { TeamDirectoryScreen } from "@/components/team/my-space/team-directory-screen";

export const metadata: Metadata = { title: "L'équipe" };

/** Mon espace › L'équipe › collègues (audit RH RHP-07, v0.598). */
export default async function MySpaceDirectory({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  await requirePage("self.view");
  const { q } = await searchParams;
  return <TeamDirectoryScreen q={typeof q === "string" ? q : ""} />;
}
