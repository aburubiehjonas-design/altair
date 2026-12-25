import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { requirePage } from "@/lib/auth/session";
import { TeamDirectoryScreen } from "@/components/team/my-space/team-directory-screen";

export const metadata: Metadata = { title: "Mes collègues" };

/** Audit RH RHP-07 (v0.598) : dans un navigateur, l'annuaire est dans « Mon espace » ; les stores gardent cette page. */
export default async function TeamDirectory({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  await requirePage("self.view");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : "";
  if (!storeAppFromUserAgent((await headers()).get("user-agent")))
    redirect(`/mon-planning/equipe/annuaire${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  return <TeamDirectoryScreen q={q} base="/moi/equipe" />;
}
