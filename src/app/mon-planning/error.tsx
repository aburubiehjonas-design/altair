"use client";
import { ModuleError } from "@/components/shell/module-error";

export default function MySpaceError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ModuleError error={error} reset={reset} module="Mon espace" home="/mon-planning" />;
}
