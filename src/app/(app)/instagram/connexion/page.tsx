import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { NetworkConnection } from "@/components/social/network-views";

export const metadata: Metadata = { title: "Connexion · Instagram" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  return <NetworkConnection s={s} network="instagram" sp={await searchParams} />;
}
