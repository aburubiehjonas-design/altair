import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { NetworkAuto } from "@/components/social/auto-view";

export const metadata: Metadata = { title: "Automatique · Instagram" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  return <NetworkAuto s={s} network="instagram" sp={await searchParams} />;
}
