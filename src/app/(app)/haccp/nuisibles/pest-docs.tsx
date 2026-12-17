"use client";
import { DocStrip } from "@/components/haccp/doc-strip";
import { addPestDocAction, removePestDocAction } from "./actions";

type Doc = { id: string; mime: string; name: string | null };

/** Contrat ou bons de passage nuisibles (v0.249). */
export function PestDocs({
  kind,
  targetId,
  docs,
  canEdit,
  addLabel,
}: {
  kind: "contrat" | "bon_passage";
  targetId: string;
  docs: Doc[];
  canEdit: boolean;
  addLabel: string;
}) {
  return (
    <DocStrip
      kind={kind}
      targetId={targetId}
      docs={docs}
      canEdit={canEdit}
      addLabel={addLabel}
      label={kind === "contrat" ? "Contrat" : "Bon de passage"}
      hrefBase="/haccp/nuisibles/document"
      addAction={addPestDocAction}
      removeAction={removePestDocAction}
    />
  );
}
