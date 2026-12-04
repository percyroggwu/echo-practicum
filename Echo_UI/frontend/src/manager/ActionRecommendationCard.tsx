import type React from "react";
import { ArrowRight, CalendarCheck, HeartHandshake, Info, Scale, Utensils } from "lucide-react";
import { colorVar } from "./actionLook";

const ICONS = { "recognition-gap": HeartHandshake, "workload-check": Scale, "team-connection": Utensils } as const;
const COLORS = { "recognition-gap": "#C76F82", "workload-check": "#3E7F8A", "team-connection": "#C58E45" } as const;

/** One suggested next step: what Echo saw, the one thing to check first, and a button. */
export default function ActionRecommendationCard({
  recommendation,
  onOpen,
}: {
  recommendation: {
    id: string;
    category: string;
    title: string;
    context: string;
    limitation: string;
    action: string;
    tool: "scheduler" | "event";
  };
  onOpen: () => void;
}) {
  const Icon = ICONS[recommendation.id as keyof typeof ICONS] ?? CalendarCheck;
  const c = COLORS[recommendation.id as keyof typeof COLORS] ?? "#63703C";
  return (
    <article className="ac-card ac-wash flex h-full flex-col p-6 transition hover:-translate-y-0.5" style={colorVar(c)}>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11.5px] font-semibold uppercase tracking-[0.14em]" style={{ color: c }}>{recommendation.category}</span>
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl text-white shadow-[0_10px_22px_-10px_var(--c)]" style={{ background: c }}>
          <Icon className="size-5" />
        </span>
      </div>
      <h3 className="mt-1 font-display text-[23px] font-semibold leading-tight tracking-tight">{recommendation.title}</h3>
      <p className="mt-3 flex-1 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">{recommendation.context}</p>
      <p className="mt-3 flex gap-1.5 text-xs leading-5 text-slate-500">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        {recommendation.limitation}
      </p>
      <button type="button" onClick={onOpen} className="ac-btn mt-5 self-start" style={{ "--btn": c } as React.CSSProperties}>
        {recommendation.tool === "scheduler" ? <CalendarCheck className="size-4" /> : <ArrowRight className="size-4" />}
        {recommendation.action}
      </button>
    </article>
  );
}
