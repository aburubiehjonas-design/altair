"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Button, buttonClass } from "@/components/ui/primitives";

/**
 * Erreur dans un module (audit du code C-25) : le reste d'ALTAIR reste utilisable, le menu reste affiché,
 * et la personne peut réessayer ou revenir à l'accueil du module. La référence (digest) permet de retrouver
 * l'erreur dans le journal du serveur, sans montrer de détail technique.
 */
export function ModuleError({
  error,
  reset,
  module,
  home,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  module: string;
  home: string;
}) {
  useEffect(() => {
    console.error(`[${module}] erreur d'affichage`, error.digest ?? error.message);
  }, [error, module]);
  return (
    <div
      className="mx-auto max-w-lg rounded-2xl border border-danger/40 bg-danger/5 p-6"
      role="alert"
      data-module-error={module}
    >
      <h1 className="text-lg font-semibold text-danger">{module} : une erreur est survenue</h1>
      <p className="mt-2 text-sm text-muted">
        L&apos;opération n&apos;a pas abouti et aucune donnée partielle n&apos;a été affichée. Vos autres modules
        fonctionnent normalement.
        {error.digest && (
          <>
            {" "}
            Référence à donner au support : <code>{error.digest}</code>.
          </>
        )}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={reset}>
          Réessayer
        </Button>
        <Link href={home} className={buttonClass("ghost")}>
          Retour à {module}
        </Link>
      </div>
    </div>
  );
}
