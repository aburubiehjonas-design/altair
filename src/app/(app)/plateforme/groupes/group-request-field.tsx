import { Input } from "@/components/ui/primitives";

/**
 * Qui a demandé l'accès (audit admin AA-02, v0.602) : obligatoire dès qu'un groupe donne un accès Administrateur dans un
 * compte client. Écrit au journal de chaque compte touché et repris dans l'e-mail envoyé à son propriétaire.
 */
export function GroupRequestField({ id, required = true }: { id: string; required?: boolean }) {
  return (
    <span className="block">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted">
        Demandé par (qui, quand, comment){required ? "" : " — obligatoire si un gérant reçoit un accès"}
      </label>
      <Input
        id={id}
        name="demande"
        required={required}
        minLength={5}
        maxLength={200}
        placeholder="Ex. : M. Martin, propriétaire, e-mail du 18/12"
        className="h-9 w-full text-sm"
        data-demande-groupe
      />
    </span>
  );
}
