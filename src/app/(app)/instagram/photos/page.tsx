import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { NetworkPhotos } from "@/components/social/network-views";

export const metadata: Metadata = { title: "Mes photos · Instagram" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  return <NetworkPhotos s={s} network="instagram" sp={await searchParams} />;
}
