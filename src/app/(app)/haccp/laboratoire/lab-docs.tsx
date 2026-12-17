"use client";
import { DocStrip } from "@/components/haccp/doc-strip";
import { addLabDocAction, removeLabDocAction } from "./actions";

type Doc = { id: string; mime: string; name: string | null };

/** Contrat du laboratoire ou rapport du passage (v0.252). */
export function LabDocs({
  kind,
  targetId,
  docs,
  canEdit,
  addLabel,
}: {
  kind: "contrat" | "rapport";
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
      label={kind === "contrat" ? "Contrat" : "Rapport"}
      hrefBase="/haccp/laboratoire/document"
      addAction={addLabDocAction}
      removeAction={removeLabDocAction}
    />
  );
}
