import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { EXPORT_PERMISSION, exportStatus, type ExportKind } from "@/lib/services/finance/accounting-ledger";
import { fiscalYearToDate } from "@/lib/finance";
import { fiscalYearEnd } from "@/lib/services/finance/pre-bilan";
import { loadScope } from "../../../scope-data";
import { exportAction } from "./actions";
import { logged } from "@/lib/fallback";
import { ownKey, param } from "@/lib/web/params";

export const metadata: Metadata = { title: "Exports comptables" };
const one = param;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const field = "h-10 w-full rounded-lg border border-border bg-surface px-2 text-sm text-fg";
const NAMES: Record<ExportKind, string> = { fec: "FEC", gl: "Grand livre" };
const PL: Record<string, string> = {
  droit: "La clé d'accès Pennylane n'a pas le droit d'export : recréez-la en suivant la page Finance › Pennylane.",
  periode: "Période invalide : la date de fin doit suivre la date de début.",
  relier: "Pennylane n'est pas relié pour cet établissement : reliez-le dans Réglages › Connexions.",
  erreur: "Pennylane n'a pas répondu, réessayez.",
};

/** Exports comptables préparés par Pennylane (lot 5) : FEC (texte) et grand livre (Excel), sur une période. */
export default async function ExportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  if (!hasPermission(s.ctx, EXPORT_PERMISSION))
    return (
      <>
        <PageHeader eyebrow="Finance" title="Exports" description="Préparés par Pennylane." />
        <Alert tone="info" title="Réservé à la direction et au comptable." />
      </>
    );
  const today = todayParis();
  // Un FEC couvre un exercice : la date de début suit le mois de clôture de la société (C19-262).
  const from = ISO.test(one(sp.du))
    ? one(sp.du)
    : fiscalYearToDate(today, (await fiscalYearEnd(s.ctx, [est])).month).from;
  const to = ISO.test(one(sp.au)) ? one(sp.au) : today;
  const kind: ExportKind = one(sp.k) === "gl" ? "gl" : "fec";
  const id = /^\d+$/.test(one(sp.id)) ? one(sp.id) : "";
  const plKey = ownKey(PL, sp.pl);
  const pl = plKey ? PL[plKey] : null;
  const self = `/finance/comptable/exports?${new URLSearchParams({ e: est, du: from, au: to, k: kind, id })}`;
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Exports"
        description="Préparés par Pennylane."
        actions={
          <EstablishmentPicker
            action="/finance/comptable/exports"
            establishments={scope.establishments}
            selected={est}
            keep={{ du: from, au: to, k: kind }}
          />
        }
      />
      {pl && (
        <div className="mb-4">
          <Alert tone="warning" title={pl} />
        </div>
      )}
      {id && (
        <LuDehors
          chez="Pennylane"
          cle={`${est}:${kind}:${id}`}
          partie={() => Suivi({ ctx: s.ctx, est, kind, id, self })}
        />
      )}
      <Card className="max-w-xl">
        <form action={exportAction} className="space-y-3">
          <FormPending />
          <input type="hidden" name="e" value={est} />
          <div className="grid gap-3 min-[360px]:grid-cols-2">
            <label className="text-xs text-muted">
              Du
              <input name="du" type="date" defaultValue={from} required className={`${field} mt-1 block`} />
            </label>
            <label className="text-xs text-muted">
              Au
              <input name="au" type="date" defaultValue={to} required className={`${field} mt-1 block`} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              name="kind"
              value="fec"
              className="h-11 flex-1 rounded-lg bg-accent px-4 text-sm font-semibold text-white"
            >
              Préparer le FEC
            </button>
            <button
              name="kind"
              value="gl"
              className="h-11 flex-1 rounded-lg border border-border bg-surface px-4 text-sm font-semibold text-fg"
            >
              Préparer le grand livre
            </button>
          </div>
        </form>
      </Card>
    </>
  );
}

/** État d'un export demandé, lu en direct chez Pennylane. */
async function Suivi({
  ctx,
  est,
  kind,
  id,
  self,
}: {
  ctx: AccessContext;
  est: string;
  kind: ExportKind;
  id: string;
  self: string;
}) {
  // C19-070 : un suivi illisible est dit, jamais affiché « En préparation » pour toujours.
  const st = await exportStatus(ctx, est, kind, id).catch(logged("comptable/exports", null));
  return (
    <Card className="mb-4 max-w-xl" data-export={st?.status ?? "inconnu"}>
      <p className="text-sm font-semibold text-fg">{NAMES[kind]}</p>
      {st?.status === "ready" ? (
        <a
          href={`/finance/comptable/exports/telecharger?${new URLSearchParams({ e: est, k: kind, id })}`}
          className="mt-3 inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-white"
        >
          Télécharger
        </a>
      ) : st?.status === "error" ? (
        <p className="mt-1 text-sm text-warning">Pennylane n'a pas pu préparer l'export.</p>
      ) : !st ? (
        <p className="mt-1 text-sm text-warning" role="status">
          Pennylane n&apos;a pas donné l&apos;état de cet export.{" "}
          <Link href={self} className="text-accent hover:underline">
            Réessayer
          </Link>{" "}
          ou préparez-le à nouveau ci-dessous.
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted">
          En préparation…{" "}
          <Link href={self} className="text-accent hover:underline">
            Actualiser
          </Link>
        </p>
      )}
    </Card>
  );
}
