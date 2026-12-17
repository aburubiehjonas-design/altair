import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { NetworkSchedule } from "@/components/social/network-views";

export const metadata: Metadata = { title: "Programmer · Facebook" };
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.manage");
  return <NetworkSchedule s={s} network="facebook" sp={await searchParams} />;
}
