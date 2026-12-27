"use client";
import { Alert } from "@/components/ui/primitives";
import type { ProductState } from "./product-actions";

export const idle: ProductState = { status: "idle", message: null };
export const Result = ({ s }: { s: ProductState }) => (
  <div aria-live="polite">
    {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
  </div>
);

export type Opt = { code: string; label: string };
