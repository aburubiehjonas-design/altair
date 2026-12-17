"use client";
import { ModuleError } from "@/components/shell/module-error";

export default function ModuleErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ModuleError error={error} reset={reset} module="Mes fichiers" home="/mes-fichiers" />;
}
