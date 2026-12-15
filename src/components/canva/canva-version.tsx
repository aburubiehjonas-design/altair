import { Img } from "@/components/ui/img";
import type { CanvaDesignRow } from "@/lib/services/canva";
import { Card, CardTitle } from "@/components/ui/primitives";
import { CanvaButton } from "./canva-button";
import { pullCanvaDesignAction, reopenCanvaDesignAction } from "@/app/(app)/canva/actions";

const dl = "inline-flex h-11 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-9";
const frDateTime = (d: Date) => d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });

/** Version Canva d'une affiche (v0.279) : aperçu de l'image rapportée, téléchargements, rouvrir, récupérer de nouveau. */
export function CanvaVersion({ design }: { design: CanvaDesignRow }) {
  return (
    <Card className="mb-5" data-canva-version>
      <CardTitle hint={design.lastImportAt ? `Rapportée de Canva le ${frDateTime(design.lastImportAt)}. L'éditeur ci-dessous garde la version ALTAIR.` : "Ouverte dans Canva : cliquez sur « Retour » dans Canva, ou sur « Récupérer depuis Canva »."}>
        Version Canva
      </CardTitle>
      <div className="flex flex-wrap items-start gap-4">
        {design.hasPng && <Img src={`/affichage/canva/${design.id}/fichier?type=png`} alt={`Aperçu de ${design.title}`} className="max-h-64 max-w-56 rounded-md border border-border object-contain" />}
        <div className="flex flex-wrap items-start gap-2">
          {design.hasPdf && <a className={dl} href={`/affichage/canva/${design.id}/fichier?type=pdf`} download>Télécharger le PDF</a>}
          {design.hasPng && <a className={dl} href={`/affichage/canva/${design.id}/fichier?type=png`} download>Télécharger l&apos;image</a>}
          <CanvaButton run={reopenCanvaDesignAction.bind(null, design.id)} label="Rouvrir dans Canva" pending="Ouverture…" />
          <CanvaButton run={pullCanvaDesignAction.bind(null, design.id)} label="Récupérer depuis Canva" pending="Récupération…" internal />
        </div>
      </div>
    </Card>
  );
}
