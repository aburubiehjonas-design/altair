import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { FLASH_DEFS, flashDate, isFlashKind } from "@/lib/flash/rules";
import { flashDetail } from "@/lib/services/flash";
import { Alert, EmptyState, buttonClass } from "@/components/ui/primitives";
import { FlashForm } from "@/components/flash/flash-form";
import { flashQuery } from "../query";

export const metadata: Metadata = { title: "Flash" };

export default async function FlashKindPage({ params, searchParams }: { params: Promise<{ kind: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("flash.view");
  const { kind } = await params;
  if (!isFlashKind(kind) || !FLASH_DEFS[kind].ready) notFound();
  const q = await flashQuery(s.ctx, await searchParams);
  if (!q.establishmentId) return <EmptyState title="Aucun établissement accessible" />;
  const d = await flashDetail(s.ctx, q.establishmentId, q.day, kind);
  const def = FLASH_DEFS[kind];

  return (
    <div className="mx-auto max-w-xl pb-28">
      <Link href={`/flash?${q.qs()}`} className={`${buttonClass("ghost", "sm")} -ml-2 mb-2`}><ArrowLeft className="h-4 w-4" aria-hidden />Flash du jour</Link>
      <header className="mb-4">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-accent">{d.establishment.name}</p>
        <h1 className="text-2xl font-bold text-fg"><span aria-hidden>{def.emoji} </span>{def.label}</h1>
        <p className="text-sm text-muted first-letter:uppercase">{flashDate(q.day)} · prévu à {d.time.replace(":", "h")}</p>
      </header>
      {d.isDemo && <Alert tone="demo" title="Organisation de démonstration">Données fictives.</Alert>}
      <FlashForm detail={JSON.parse(JSON.stringify(d))} />
    </div>
  );
}
