"use client";
import { useRef, type FormEvent, type ReactNode } from "react";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { FormPending } from "@/components/ui/form-pending";

/**
 * Geste qui change la comptabilité dans Pennylane (audit Finance FI-02, v0.600) : la fenêtre de confirmation dit ce qui
 * change avant tout envoi. Le champ « confirm » ne vaut « 1 » qu'après « Confirmer » : le serveur refuse le geste sans lui.
 * Un oui ne sert qu'une fois (C12-282) : le bouton est bloqué pendant l'envoi, et l'appui suivant repose la question. Avant,
 * un deuxième appui pendant l'envoi, ou après un essai sans réseau, repartait vers Pennylane sans rien demander.
 */
export function ConfirmForm({
  action,
  message,
  confirmLabel,
  danger,
  className,
  children,
}: {
  action: (f: FormData) => Promise<void>;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const flag = useRef<HTMLInputElement>(null);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const form = e.currentTarget;
    const consume = () => {
      if (flag.current) flag.current.value = "";
    };
    // Envoi arrêté sans réseau (FormPending) : ni question, ni oui gardé pour plus tard.
    if (e.defaultPrevented) return consume();
    if (flag.current?.value === "1") {
      // React lit les champs juste après ce gestionnaire : le oui s'efface une fois l'envoi parti.
      queueMicrotask(consume);
      return;
    }
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    void askConfirm({ title: "Changer dans Pennylane ?", message, confirmLabel, danger }).then((ok) => {
      if (!ok || !flag.current) return;
      flag.current.value = "1";
      form.requestSubmit(submitter && form.contains(submitter) ? submitter : undefined);
    });
  };
  return (
    <form action={action} onSubmit={onSubmit} className={className}>
      <input ref={flag} type="hidden" name="confirm" defaultValue="" />
      <FormPending />
      {children}
    </form>
  );
}
