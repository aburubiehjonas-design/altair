import Link from "next/link";
import { Alert } from "@/components/ui/primitives";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { logged } from "@/lib/fallback";
import { recalledLots } from "@/lib/services/haccp/haccp-alerts";
import { expiryKindLabel } from "@/lib/services/haccp/stock-expiry";
import type { getTransfer } from "@/lib/services/purchasing/stock-transfers";
import { todayParis } from "@/lib/web/scope";

const day = (d: string) => d.split("-").reverse().join("/");

/** Dates limites et lots partis avec les produits (C01-392) : ce qui est suivi à l'arrivée, et ce qui reste à y noter. */
export async function TransferDates({
  ctx,
  transfer,
  to,
  place,
}: {
  ctx: AccessContext;
  transfer: NonNullable<Awaited<ReturnType<typeof getTransfer>>>;
  to: string;
  /** « à Lyon », « au Bistrot du Port ». */
  place: string;
}) {
  const { followed, toNote } = transfer.dates;
  if (!followed.length && !toNote.length) return null;
  const name = (id: string) => transfer.lines.find((l) => l.line.itemId === id)?.name ?? "Produit";
  const recalled = hasPermission(ctx, "haccp.view")
    ? await recalledLots(
        ctx,
        followed.map((f) => f.lotNumber),
      ).catch(logged("transferts/rappels", []))
    : [];
  const today = todayParis();
  const passed = followed.filter((f) => f.kind === "dlc" && f.expiresOn < today);
  const link = (
    <Link href={`/stocks/dates-limites?e=${to}`} className="underline">
      Dates limites
    </Link>
  );
  return (
    <div className="mb-4 space-y-4">
      {recalled.length > 0 && (
        <Alert tone="danger" title={`Lot rappelé par le fournisseur : ${recalled.join(", ")}`}>
          Ne l&apos;utilisez pas et mettez-le à part.
        </Alert>
      )}
      {passed.length > 0 && (
        <Alert tone="danger" title="DLC dépassée">
          {passed.map((f) => name(f.itemId)).join(", ")} : ne servez pas ce produit, jetez-le.
        </Alert>
      )}
      {toNote.length > 0 && (
        <Alert tone="warning" title={`Date limite à noter ${place}`}>
          {toNote.map(name).join(", ")} : ALTAIR ne sait pas quel lot a été envoyé. Lisez l&apos;étiquette, puis notez
          la date dans {link}.
        </Alert>
      )}
      {followed.length > 0 && (
        <Alert tone="info" title={`Dates limites suivies ${place}`}>
          {followed
            .map(
              (f) =>
                `${name(f.itemId)}, ${expiryKindLabel(f.kind)} du ${day(f.expiresOn)}${f.lotNumber ? `, lot ${f.lotNumber}` : ""}`,
            )
            .join(" ; ")}
          . Vérifiez-les sur l&apos;étiquette. Une erreur se corrige dans {link}.
        </Alert>
      )}
    </div>
  );
}
