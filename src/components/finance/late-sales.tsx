import Link from "next/link";
import { Alert } from "@/components/ui/primitives";
import { lateSalesNotice, type LateSales } from "@/lib/home/late-sales";

/** Ventes pas toutes reçues sur la période : les charges de ces jours comptent déjà, le résultat affiché est trop bas (C19-125). */
export function LateSalesAlert({ late, names }: { late: LateSales[]; names: ReadonlyMap<string, string> }) {
  const text = lateSalesNotice(late, names);
  if (!text) return null;
  return (
    <div className="mb-4" data-late-sales>
      <Alert tone="warning" title="Ventes pas toutes reçues : le résultat est sans doute trop bas">
        {text} Les charges des jours suivants sont déjà comptées, sans ventes en face.{" "}
        <Link href="/ventes" className="font-semibold text-accent hover:underline">
          Importer les ventes
        </Link>
      </Alert>
    </div>
  );
}
