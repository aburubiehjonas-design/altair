import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { todayParis } from "@/lib/web/scope";
import { EmptyState } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { CashView } from "./cash-view";

export const metadata: Metadata = { title: "Trésorerie" };

/** Audit Finance F-01 (v0.459) : une seule Trésorerie, lue dans Pennylane (relevés importés en secours seulement). */
export default async function TreasuryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  return <CashView ctx={s.ctx} sp={sp} establishments={scope.establishments} est={est} today={todayParis()} />;
}
