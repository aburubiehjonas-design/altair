"use client";
import { useState, useTransition } from "react";
import { BANK_CATEGORIES } from "@/lib/bank/rules";
import { categoryAction } from "../actions";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";

/** Classement d'une opération en une touche (enregistré dès le choix). */
export function CategorySelect({
  id,
  value,
  negative,
  locked,
}: {
  id: string;
  value: string | null;
  negative: boolean;
  locked: boolean;
}) {
  const [v, setV] = useState(value ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const options = BANK_CATEGORIES.filter(
    (c) => c.dir === "any" || c.dir === (negative ? "out" : "in") || c.code === value,
  );
  return (
    <span className="inline-flex min-w-0 flex-col max-sm:order-last max-sm:basis-full">
      <select
        aria-label="Catégorie"
        value={v}
        disabled={pending || locked}
        onChange={(e) => {
          const next = e.target.value;
          setV(next);
          setMsg(null);
          start(async () => {
            const r = await envoiSansCoupure(categoryAction(id, next || null), {
              status: "error" as const,
              message: GESTE_COUPURE,
            });
            if (r.status === "error") {
              setMsg(r.message);
              setV(value ?? "");
            }
          });
        }}
        className={`h-10 w-full truncate rounded-btn border px-2 text-xs sm:w-auto sm:max-w-56 lg:h-8 ${v ? "border-border" : "border-warning text-warning"}`}
      >
        <option value="">À classer</option>
        {options.map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
          </option>
        ))}
      </select>
      {msg && (
        <span role="alert" className="text-xs text-danger">
          {msg}
        </span>
      )}
    </span>
  );
}
