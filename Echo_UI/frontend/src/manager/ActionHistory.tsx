import clsx from "clsx";
import {
  Ban,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Gift,
  RotateCcw,
  Trash2,
  Utensils,
} from "lucide-react";
import { Badge, Button, Empty } from "../components/ui";
import { VENUES } from "./mockActionData";
import { formatDate, formatTime } from "./schedulingUtils";
import type { ActionStatus, EchoAction } from "./actionTypes";

const TONES: Record<
  ActionStatus,
  "slate" | "amber" | "blue" | "red" | "green"
> = {
  Draft: "slate",
  Planned: "amber",
  "Confirmed in prototype": "blue",
  Cancelled: "red",
  Completed: "green",
};

/** How a status reads to the manager (the stored value stays the same). */
export function statusLabel(action: EchoAction) {
  if (action.status === "Confirmed in prototype") return action.kind === "recognition" ? "Sent" : action.bookingRef ? "Booked" : "Confirmed";
  return action.status;
}

export default function ActionHistory({
  actions,
  onStatus,
  onRemove,
}: {
  actions: EchoAction[];
  onStatus: (id: string, status: ActionStatus) => void;
  /** Takes an action out of the history (the page offers Undo). */
  onRemove?: (id: string) => void;
}) {
  if (!actions.length)
    return (
      <Empty icon={CalendarCheck} title="No saved actions yet">
        Meetings, room bookings and team events you plan will
        appear here and survive a browser refresh.
      </Empty>
    );
  return (
    <div className="space-y-3">
      {actions.map((action) => {
        const venue =
          action.kind === "event"
            ? VENUES.find((item) => item.id === action.venueId)
            : null;
        return (
          <article
            key={action.id}
            className={clsx(
              "rounded-2xl border bg-white p-4 shadow-sm dark:bg-slate-900",
              action.status === "Cancelled"
                ? "border-slate-200 opacity-70 dark:border-slate-800"
                : "border-slate-200 dark:border-slate-800",
            )}
          >
            <div className="flex flex-wrap items-start gap-3">
              <span
                className={clsx(
                  "grid size-10 shrink-0 place-items-center rounded-xl",
                  action.kind === "meeting"
                    ? "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/10 dark:text-indigo-300"
                    : action.kind === "recognition"
                      ? "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300"
                      : "bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300",
                )}
              >
                {action.kind === "meeting" ? (
                  <CalendarCheck className="size-5" />
                ) : action.kind === "recognition" ? (
                  <Gift className="size-5" />
                ) : (
                  <Utensils className="size-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="font-semibold">{action.title}</h4>
                  <Badge tone={TONES[action.status]}>
                    {statusLabel(action)}
                  </Badge>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3.5" />{" "}
                    {formatDate(action.slot.date)}
                    {action.kind !== "recognition" && (
                      <>
                        {" "}· {formatTime(action.slot.start)}–{formatTime(action.slot.end)}
                      </>
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Building2 className="size-3.5" />
                    {action.kind === "meeting"
                      ? action.location.label
                      : action.kind === "recognition"
                        ? (action.gift ?? "Note")
                        : (venue?.name ?? "Venue")}
                  </span>
                  {action.bookingRef && (
                    <span className="font-mono">{action.bookingRef}</span>
                  )}
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  {action.origin.label}
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {action.kind !== "recognition" &&
                  action.status !== "Cancelled" &&
                  action.status !== "Completed" && (
                    <>
                      <Button
                        variant="ghost"
                        icon={CheckCircle2}
                        onClick={() => onStatus(action.id, "Completed")}
                      >
                        Complete
                      </Button>
                      <Button
                        variant="ghost"
                        icon={Ban}
                        onClick={() => onStatus(action.id, "Cancelled")}
                      >
                        {action.bookingRef ? "Cancel booking" : "Cancel"}
                      </Button>
                    </>
                  )}
                {action.status === "Cancelled" && (
                  <Button
                    variant="ghost"
                    icon={RotateCcw}
                    onClick={() => onStatus(action.id, action.bookingRef ? "Confirmed in prototype" : "Planned")}
                  >
                    {action.bookingRef ? "Rebook" : "Restore as planned"}
                  </Button>
                )}
                {onRemove && (
                  <Button
                    variant="ghost"
                    icon={Trash2}
                    onClick={() => onRemove(action.id)}
                    aria-label={`Remove ${action.title} from history`}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
