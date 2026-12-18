import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { SocialStatsAll } from "@/components/social/network-views";

export const metadata: Metadata = { title: "Statistiques · Réseaux sociaux" };
export const dynamic = "force-dynamic";

/** Statistiques réunies d'Instagram et de Facebook (v0.568, demande du porteur du 18/12/2026). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  return <SocialStatsAll s={s} sp={await searchParams} />;
}
