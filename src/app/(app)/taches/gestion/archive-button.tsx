"use client";
import { useActionState } from "react";
import { archiveTaskAction } from "../actions";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };
export function ArchiveTaskButton({ id, archived }: { id: string; archived: boolean }) {
  const [s, a, p] = useActionState(archiveTaskAction, idle);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archived" value={archived ? "0" : "1"} />
      <button
        type="submit"
        disabled={p}
        className="inline-flex h-8 items-center rounded-btn px-2.5 text-meta font-semibold text-muted hover:bg-surface-2 hover:text-danger disabled:opacity-50"
      >
        {archived ? "Réactiver" : "Archiver"}
      </button>
      {s.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}
