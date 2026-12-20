import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { FacebookReviewsView } from "@/components/social/network-views";

export const metadata: Metadata = { title: "Avis · Facebook" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reviews.view");
  return <FacebookReviewsView s={s} sp={await searchParams} />;
}
