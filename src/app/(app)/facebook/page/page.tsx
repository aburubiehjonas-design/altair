import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { FacebookPageView } from "@/components/social/network-views";

export const metadata: Metadata = { title: "Ma page · Facebook" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  return <FacebookPageView s={s} sp={await searchParams} />;
}
