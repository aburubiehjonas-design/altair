/** « Arrêter l'envoi » d'un envoi groupé de réponses, sur la page Avis et sur les Réponses aux avis. */
import { ActionForm } from "@/components/ui/action-form";
import { nombre } from "@/lib/format/nombre";
import { stopBulkRepliesAction } from "./google-actions";

export function ArretEnvoi({ estId, quoi, n }: { estId: string; quoi: "anciens" | "corrections"; n: number }) {
  const reste = n > 1 ? `Les ${nombre(n)} réponses pas encore parties` : "La réponse pas encore partie";
  return (
    <ActionForm
      action={stopBulkRepliesAction}
      hidden={{ establishmentId: estId, quoi }}
      submit="Arrêter l'envoi"
      pending="Arrêt…"
      confirm={`Arrêter l'envoi ? ${reste} ne ${n > 1 ? "seront" : "sera"} pas ${n > 1 ? "publiées" : "publiée"} sur Google. Celles déjà en ligne y restent.`}
      className="mt-3 space-y-1"
      buttonClass="h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9"
    />
  );
}
