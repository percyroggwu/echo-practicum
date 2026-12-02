import {
  ArrowLeft,
  Award,
  BookmarkPlus,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Gift,
  HeartHandshake,
  History,
  ListChecks,
  Megaphone,
  NotebookPen,
  PartyPopper,
  Trash2,
  Users,
  Utensils,
  X,
  type LucideIcon,
} from "lucide-react";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "../components/ui";
import ActionHistory from "./ActionHistory";
import ActionRecommendationCard from "./ActionRecommendationCard";
import { loadActions, nextActionId, saveActions } from "./actionStore";
import type {
  ActionStatus,
  EchoAction,
  MeetingRecord,
  Participant,
  RecognitionRecord,
  SchedulerPrefill,
  TeamEventRecord,
} from "./actionTypes";
import MeetingScheduler from "./MeetingScheduler";
import { RECOMMENDATIONS } from "./mockActionData";
import { api } from "../lib/api";
import OfficeSpaceFinder from "./OfficeSpaceFinder";
import { isParticipantSlotFree, isRoomFree } from "./schedulingUtils";
import TeamEventPlanner from "./TeamEventPlanner";
import RecognizeTool from "./RecognizeTool";
import AnswerPlanSection, { personId, planParticipants, type ProposedMeeting } from "./AnswerPlanSection";
import { demoRef } from "./booking";
import type { AnswerPlan } from "./visual";
import type { EventPrefill, RoomPrefill } from "./AnswerPlanSection";

type Tool = "overview" | "scheduler" | "rooms" | "event" | "actions" | "recognize";

/** The Action Center grouped by purpose: thanking someone is about the relationship, not only an email. */
const PURPOSES: { title: string; line: string; icon: LucideIcon; tone: string; items: { title: string; icon: LucideIcon; tool?: Tool }[] }[] = [
  {
    title: "Recognize",
    line: "Say thank you, in your own words",
    icon: HeartHandshake,
    tone: "from-rose-500 to-orange-500",
    items: [
      { title: "Recognition note or gift card", icon: Gift, tool: "recognize" },
      { title: "Shout-out at the all-hands", icon: Megaphone },
      { title: "Nominate for an award", icon: Award },
    ],
  },
  {
    title: "Connect",
    line: "Talk it through, one to one",
    icon: Users,
    tone: "from-indigo-500 to-violet-600",
    items: [
      { title: "Schedule a 1:1 or meeting", icon: CalendarCheck, tool: "scheduler" },
      { title: "Find and book a room", icon: Building2, tool: "rooms" },
    ],
  },
  {
    title: "Celebrate",
    line: "Bring both teams together",
    icon: PartyPopper,
    tone: "from-amber-500 to-rose-500",
    items: [{ title: "Team lunch or dinner, table booked", icon: Utensils, tool: "event" }],
  },
  {
    title: "Remember",
    line: "Make sure it counts later",
    icon: ListChecks,
    tone: "from-teal-500 to-cyan-600",
    items: [
      { title: "Add to their review notes", icon: NotebookPen },
      { title: "Add to their wish list", icon: BookmarkPlus },
    ],
  },
];

/** A confirmation at the bottom of the screen, always in view. It fades after a few seconds and can offer Undo. */
function Toast({ text, onUndo, onClose }: { text: string; onUndo?: () => void; onClose: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 8000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <div
        role="status"
        className="ping-card pointer-events-auto flex w-[min(92vw,520px)] items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-2xl ring-1 ring-white/10 dark:bg-slate-100 dark:text-slate-900"
      >
        <CheckCircle2 className="size-5 shrink-0 text-emerald-400 dark:text-emerald-600" />
        <span className="min-w-0 flex-1">{text}</span>
        {onUndo && (
          <button onClick={onUndo} className="shrink-0 rounded-lg px-2.5 py-1 font-semibold text-amber-300 transition hover:bg-white/10 active:scale-95 dark:text-amber-700 dark:hover:bg-slate-900/10">
            Undo
          </button>
        )}
        <button onClick={onClose} aria-label="Dismiss" className="shrink-0 rounded-lg p-1 text-white/60 transition hover:text-white dark:text-slate-500 dark:hover:text-slate-900">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}

export default function ActionCenter({
  managerId,
  teamName,
  partners = [],
  launch,
  plan,
}: {
  managerId: string;
  teamName: string;
  /** Teams this manager's people have helped, for inviting along to a lunch. */
  partners?: string[];
  /** Opens a tool straight away: the scheduler with a prefill, or the lunch planner or Recognize with someone in mind. */
  launch?: { token: number; prefill?: SchedulerPrefill; tool?: "event" | "recognize"; partnerTeam?: string; person?: string } | null;
  /** When opened from an answer: the actions Echo suggested for it, shown first. */
  plan?: AnswerPlan | null;
}) {
  // Noah's real team, so a 1:1 can be planned with the person Echo found rather than a placeholder name.
  const [roster, setRoster] = useState<Participant[]>([]);
  useEffect(() => {
    let live = true;
    api
      .teamRoster(managerId)
      .then((rows) => {
        if (!live) return;
        setRoster(
          rows.map((row) => ({
            id: personId(managerId, row.id),
            name: row.name,
            role: row.role,
            team: teamName,
            initials: row.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2),
          })),
        );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [managerId, teamName]);
  const participants = useMemo(() => {
    const seen = new Set<string>();
    return [...(plan ? planParticipants(plan, managerId, teamName) : []), ...roster].filter((person) => !seen.has(person.id) && !!seen.add(person.id));
  }, [managerId, teamName, plan, roster]);
  const [actions, setActions] = useState<EchoAction[]>(() =>
    loadActions(managerId),
  );
  const [tool, setTool] = useState<Tool>(launch?.tool ?? (launch ? "scheduler" : "overview"));
  const [prefill, setPrefill] = useState<SchedulerPrefill | null>(
    launch?.prefill ?? null,
  );
  const [notice, setNotice] = useState("");
  // What the history looked like before the last removal, so Undo can bring it back.
  const [undo, setUndo] = useState<EchoAction[] | null>(null);
  // Filled in when an answer's action opens the event planner or the room finder.
  const [eventPrefill, setEventPrefill] = useState<EventPrefill | null>(
    launch?.partnerTeam ? { partnerTeam: launch.partnerTeam, origin: { kind: "existing-evidence", label: "Opened from Home" } } : null,
  );
  const [roomPrefill, setRoomPrefill] = useState<RoomPrefill | null>(null);
  // Each tool opens at its top, not wherever the page was scrolled to.
  const top = useRef<HTMLSpanElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    // On first open the page starts at the very top (with the answer picker above); later tool changes scroll here.
    if (!opened.current) {
      opened.current = true;
      document.getElementById("echo-main")?.scrollTo({ top: 0 });
      return;
    }
    top.current?.scrollIntoView({ block: "start" });
  }, [tool]);
  function commit(next: EchoAction[], message?: string) {
    setUndo(null);
    setActions(next);
    saveActions(managerId, next);
    if (message) setNotice(message);
  }
  function saveMeeting(meeting: Omit<MeetingRecord, "id" | "createdAt">) {
    const record: MeetingRecord = {
      ...meeting,
      id: nextActionId(managerId, "meeting", actions),
      createdAt: new Date().toISOString(),
    };
    commit(
      [record, ...actions],
      meeting.bookingRef
        ? `Booked. Reference ${meeting.bookingRef}. You'll find it in My actions.`
        : "Meeting scheduled. You'll find it in My actions.",
    );
    setTool(plan ? "overview" : "actions");
  }
  /** Saves every meeting Echo lined up, once the manager agreed to the whole set. */
  function saveAll(meetings: ProposedMeeting[]) {
    let next = actions;
    for (const { person: _person, ...meeting } of meetings)
      next = [{ ...meeting, ...(meeting.location.type === "room" ? { bookingRef: demoRef("RM") } : {}), id: nextActionId(managerId, "meeting", next), createdAt: new Date().toISOString() }, ...next];
    commit(
      next,
      `${meetings.length} meeting${meetings.length === 1 ? "" : "s"} booked, rooms reserved. You'll find them in My actions.`,
    );
  }
  /** Keeps a sent recognition note or gift card in My actions. */
  function saveRecognition(item: Omit<RecognitionRecord, "id" | "createdAt">) {
    const record: RecognitionRecord = {
      ...item,
      id: nextActionId(managerId, "recognition", actions),
      createdAt: new Date().toISOString(),
    };
    commit([record, ...actions]);
  }
  function saveEvent(event: Omit<TeamEventRecord, "id" | "createdAt">) {
    const record: TeamEventRecord = {
      ...event,
      id: nextActionId(managerId, "event", actions),
      createdAt: new Date().toISOString(),
    };
    commit(
      [record, ...actions],
      event.bookingRef
        ? `Table booked. Reference ${event.bookingRef}.`
        : "Team lunch plan saved.",
    );
    setTool(plan ? "overview" : "actions");
  }
  function removeActions(ids: string[], message: string) {
    const before = actions;
    commit(
      actions.filter((item) => !ids.includes(item.id)),
      message,
    );
    setUndo(before);
  }
  function restore() {
    if (!undo) return;
    commit(undo, "Restored.");
  }
  function open(toolName: Tool, nextPrefill: SchedulerPrefill | null = null) {
    setUndo(null);
    setNotice("");
    setPrefill(nextPrefill);
    setEventPrefill(null);
    setRoomPrefill(null);
    setTool(toolName);
  }
  function updateStatus(id: string, status: ActionStatus) {
    const action = actions.find((item) => item.id === id);
    if (!action) return;
    // Restoring or rebooking a cancelled action must not clash with what was booked since.
    if (action.status === "Cancelled" && status !== "Cancelled" && status !== "Completed") {
      const participantsFree = isParticipantSlotFree(
        action.participantIds,
        action.slot,
        actions,
        action.id,
      );
      const roomFree =
        action.kind !== "meeting" ||
        action.location.type !== "room" ||
        !action.location.roomId ||
        isRoomFree(action.location.roomId, action.slot, actions, action.id);
      if (!participantsFree || !roomFree) {
        setNotice(
          "This can't be rebooked at its old time: a participant or the room is now taken.",
        );
        return;
      }
    }
    commit(
      actions.map((item) => (item.id === id ? { ...item, status } : item)),
      status === "Cancelled"
        ? "Cancelled. The room and everyone's time are free again."
        : undefined,
    );
  }
  if (tool === "scheduler")
    return (
      <>
      <span ref={top} />
      <MeetingScheduler
        managerId={managerId}
        participants={participants}
        actions={actions}
        prefill={prefill}
        onSave={saveMeeting}
        onBack={() => open("overview")}
      />
      </>
    );
  if (tool === "event")
    return (
      <>
      <span ref={top} />
      <TeamEventPlanner
        managerId={managerId}
        teamName={teamName}
        participants={participants.slice(0, 12)}
        partners={partners}
        actions={actions}
        onSave={saveEvent}
        onBack={() => open("overview")}
        prefill={eventPrefill}
      />
      </>
    );
  if (tool === "recognize")
    return (
      <>
      <span ref={top} />
      <RecognizeTool
        managerId={managerId}
        participants={participants}
        initialName={launch?.person}
        onSave={saveRecognition}
        onBack={() => open("overview")}
        onDone={(message) => {
          open("overview");
          setNotice(message);
        }}
      />
      </>
    );
  if (tool === "rooms")
    return (
      <section className="space-y-5">
        <span ref={top} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => open("overview")}
              className="mb-2 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600"
            >
              <ArrowLeft className="size-4" /> Action Center
            </button>
            <h2 className="text-2xl font-semibold">Find a room</h2>
            <p className="mt-1 text-sm text-slate-500">
              {roomPrefill
                ? `Pick a room for: ${roomPrefill.title}`
                : "See which rooms are free right now."}
            </p>
          </div>
          
        </div>
        <OfficeSpaceFinder
          standalone
          actions={actions}
          onSaveStandalone={(room, slot) =>
            saveMeeting({
              kind: "meeting",
              managerId,
              title: roomPrefill
                ? `${roomPrefill.title} · ${room.name}`
                : `Office space plan · ${room.name}`,
              purpose: roomPrefill ? "Team engagement" : "General team meeting",
              description:
                roomPrefill?.description ??
                "Independent room-selection preview created in Action Center.",
              participantIds: [],
              slot,
              duration:
                Number(slot.end.slice(0, 2)) * 60 +
                Number(slot.end.slice(3)) -
                (Number(slot.start.slice(0, 2)) * 60 +
                  Number(slot.start.slice(3))),
              location: { type: "room", roomId: room.id, label: room.name },
              agenda:
                roomPrefill?.agenda ??
                "Confirm participants and meeting purpose before using this plan.",
              status: "Planned",
              origin: roomPrefill?.origin ?? {
                kind: "manager-created",
                label: "Created in Office Space Finder",
              },
            })
          }
        />
      </section>
    );
  if (tool === "actions")
    return (
      <section className="space-y-5">
        <span ref={top} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <button
              type="button"
              onClick={() => open("overview")}
              className="mb-2 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600"
            >
              <ArrowLeft className="size-4" /> Action Center
            </button>
            <h2 className="flex items-center gap-2 text-2xl font-semibold">
              <History className="size-6 text-indigo-500" /> My actions
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Saved in this browser only. No HR records change.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {actions.length > 0 && (
              <Button
                variant="ghost"
                icon={Trash2}
                onClick={() => removeActions(actions.map((a) => a.id), `All ${actions.length} actions removed.`)}
              >
                Clear all
              </Button>
            )}
            <Button
              variant="primary"
              icon={CalendarCheck}
              onClick={() => open("scheduler")}
            >
              New meeting
            </Button>
          </div>
        </div>
        {notice && (
          <Toast text={notice} onUndo={undo ? restore : undefined} onClose={() => { setNotice(""); setUndo(null); }} />
        )}
        <ActionHistory
          actions={actions}
          onStatus={updateStatus}
          onRemove={(id) => removeActions([id], `Removed “${actions.find((a) => a.id === id)?.title ?? "action"}”.`)}
        />
      </section>
    );

  return (
    <section className="space-y-8">
      <span ref={top} />
      {plan && notice && (
        <Toast text={notice} onUndo={undo ? restore : undefined} onClose={() => { setNotice(""); setUndo(null); }} />
      )}
      {plan ? (
        <AnswerPlanSection
          plan={plan}
          managerId={managerId}
          actions={actions}
          onSchedule={(next) => open("scheduler", next)}
          onEvent={(next) => {
            open("event");
            setEventPrefill(next);
          }}
          onRoom={(next) => {
            open("rooms");
            setRoomPrefill(next);
          }}
          onConfirmAll={saveAll}
        />
      ) : (
      <div className="ask-hero relative overflow-hidden rounded-3xl px-6 py-7 text-white sm:px-8">
        <div className="relative">
          <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Action Center
          </h1>
          <p className="mt-2 text-[15px] text-[#dfe6cf]">
            Turn what Echo found into a next step. Nothing happens without your approval.
          </p>
        </div>
      </div>
      )}

      {!plan && (
      <section>
        <h2 className="text-xl font-semibold">Suggested for your team</h2>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {RECOMMENDATIONS.map((item, index) => (
            <ActionRecommendationCard
              key={item.id}
              recommendation={item}
              onOpen={() =>
                item.tool === "event"
                  ? open("event")
                  : open("scheduler", {
                      title: item.title,
                      purpose:
                        index === 0
                          ? "Recognition discussion"
                          : "Workload check-in",
                      description: `${item.context} ${item.limitation}`,
                      participantIds: [participants[index]?.id ?? participants[0]?.id].filter((id): id is string => !!id),
                      origin: {
                        kind: "existing-evidence",
                        label: item.category,
                        insightId: item.id,
                      },
                    })
              }
            />
          ))}
        </div>
      </section>
      )}

      {!plan && notice && (
        <Toast text={notice} onUndo={undo ? restore : undefined} onClose={() => { setNotice(""); setUndo(null); }} />
      )}

      <section>
        <h2 className="text-xl font-semibold">What you can do</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {PURPOSES.map((group) => (
            <div key={group.title} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className={`bg-gradient-to-br ${group.tone} p-4 text-white`}>
                <group.icon className="size-6" />
                <h3 className="mt-3 text-lg font-semibold">{group.title}</h3>
                <p className="text-xs text-white/85">{group.line}</p>
              </div>
              <ul className="space-y-1 p-2">
                {group.items.map((item) => (
                  <li key={item.title}>
                    <button
                      type="button"
                      disabled={!item.tool}
                      onClick={() => item.tool && open(item.tool)}
                      title={item.tool ? undefined : "Not connected yet"}
                      className={clsx(
                        "flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition",
                        item.tool ? "font-medium hover:bg-slate-50 dark:hover:bg-slate-800" : "cursor-not-allowed text-slate-400 dark:text-slate-500",
                      )}
                    >
                      <item.icon className="size-4 shrink-0" />
                      <span className="flex-1">{item.title}</span>
                      {!item.tool && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800">Soon</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">My actions</h2>
          </div>
          <div className="flex gap-1">
            {actions.length > 0 && (
              <Button
                variant="ghost"
                icon={Trash2}
                onClick={() => removeActions(actions.map((a) => a.id), `All ${actions.length} action${actions.length === 1 ? "" : "s"} removed.`)}
              >
                Clear all
              </Button>
            )}
            {actions.length > 3 && (
              <Button variant="ghost" onClick={() => open("actions")}>
                View all
              </Button>
            )}
          </div>
        </div>
        <Card className="mt-4 p-4">
          <ActionHistory
            actions={actions.slice(0, 3)}
            onStatus={updateStatus}
            onRemove={(id) => removeActions([id], `Removed “${actions.find((a) => a.id === id)?.title ?? "action"}”.`)}
          />
        </Card>
      </section>
    </section>
  );
}
