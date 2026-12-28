import { waitingText } from "./waiting-text";

/** Sous une demande en attente : quand elle est partie, et quoi faire si les jours sont passés. */
export function WaitingLine({ sentAt, lastDay }: { sentAt: Date; lastDay: string }) {
  const w = waitingText(sentAt, lastDay);
  return (
    <span className={`block text-xs ${w.late ? "text-warning" : "text-muted"}`} data-demande-envoyee>
      {w.text}
    </span>
  );
}
