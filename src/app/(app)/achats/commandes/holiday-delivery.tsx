"use client";
import { useClosedDays } from "@/components/purchasing/closed-days";
import { closedDeliveryWarning, holidayDeliveryWarning } from "@/lib/purchasing/holiday-delivery";

/**
 * Sous une date de livraison : prévient quand elle tombe un jour férié ou un jour où le restaurant est fermé. La zone reste en
 * place pour être lue à voix haute.
 */
export function HolidayDelivery({ date }: { date: string | null | undefined }) {
  const closed = closedDeliveryWarning(date, useClosedDays());
  const holiday = holidayDeliveryWarning(date);
  return (
    <div role="status">
      {closed && (
        <p className="mt-1 text-xs text-warning" data-closed-delivery>
          {closed}
        </p>
      )}
      {holiday && (
        <p className="mt-1 text-xs text-warning" data-holiday-delivery>
          {holiday}
        </p>
      )}
    </div>
  );
}
