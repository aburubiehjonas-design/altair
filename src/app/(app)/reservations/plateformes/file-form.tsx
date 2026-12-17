"use client";
import { useActionState } from "react";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { partnerFileAction, type PartnerFileState } from "../actions";

/** Secours : fichier CSV pivot (formats natifs des plateformes non vérifiés). */
export function PartnerFileForm({ establishmentId }: { establishmentId: string }) {
  const [state, action, pending] = useActionState<PartnerFileState, FormData>(partnerFileAction, {
    status: "idle",
    message: null,
    issues: [],
  });
  const submit = useKeptSubmit(state, action);
  return (
    <form action={action} onSubmit={submit} className="space-y-3" data-partner-file>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <div>
        <Label htmlFor="pf-file" required>
          Fichier CSV (2 Mo max.)
        </Label>
        <Input id="pf-file" name="file" type="file" accept=".csv,text/csv,.txt" required className="py-1.5" />
      </div>
      <Button type="submit" disabled={pending}>
        {pending ? "Lecture…" : "Lire le fichier"}
      </Button>
      <div aria-live="polite">
        {state.message && (
          <Alert tone={state.status === "success" ? "success" : "danger"} title={state.message}>
            {state.issues.length > 0 && (
              <ul className="mt-2 max-h-48 list-disc overflow-auto pl-5 text-xs">
                {state.issues.map((i, k) => (
                  <li key={k}>
                    {i.line > 0 ? `Ligne ${i.line}` : i.column ? `Réf. ${i.column}` : "Fichier"}
                    {i.line > 0 && i.column ? ` (${i.column})` : ""} : {i.message}
                  </li>
                ))}
              </ul>
            )}
          </Alert>
        )}
      </div>
    </form>
  );
}
