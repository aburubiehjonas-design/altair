import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { NetworkComments } from "@/components/social/engagement-views";

export const metadata: Metadata = { title: "Commentaires · Instagram" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  return <NetworkComments s={s} network="instagram" sp={await searchParams} />;
}
