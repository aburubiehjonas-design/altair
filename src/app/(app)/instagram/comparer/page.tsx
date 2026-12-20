import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { InstagramCompare } from "@/components/social/engagement-views";

export const metadata: Metadata = { title: "Comparer · Instagram" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  return <InstagramCompare s={s} sp={await searchParams} />;
}
