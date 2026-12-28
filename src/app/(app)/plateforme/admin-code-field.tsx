import { Input } from "@/components/ui/primitives";
import { HORS_SIGNATURE } from "@/lib/web/coupure-reseau";

/** Champ du code à 6 chiffres de l'application d'authentification, redemandé avant un geste grave (audit admin AA-07). */
export function AdminCodeField({ id, className }: { id: string; className?: string }) {
  return (
    <span className={className ?? "block"}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-muted">
        Code de votre application d&apos;authentification
      </label>
      <input type="hidden" name={HORS_SIGNATURE} value="code" />
      <Input
        id={id}
        name="code"
        required
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9\s\-]{6,7}"
        maxLength={7}
        placeholder="123 456"
        className="h-10 w-36 tracking-widest"
        data-code-admin
      />
    </span>
  );
}
