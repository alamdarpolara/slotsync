"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Lock,
  Sparkles,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type PreviewStageId = "pick" | "hold" | "confirmed";

const STAGES: readonly {
  id: PreviewStageId;
  step: string;
  label: string;
}[] = [
  { id: "pick", step: "1", label: "Pick time" },
  { id: "hold", step: "2", label: "Timed hold" },
  { id: "confirmed", step: "3", label: "Confirmed" },
];

const SAMPLE_SLOTS = [
  { time: "09:30 AM", state: "open" },
  { time: "10:15 AM", state: "selected" },
  { time: "11:00 AM", state: "open" },
  { time: "02:00 PM", state: "taken" },
  { time: "03:30 PM", state: "open" },
  { time: "04:15 PM", state: "open" },
] as const;

export function BookingPreview() {
  const [activeStage, setActiveStage] = useState<PreviewStageId>("pick");
  const [selectedSlot, setSelectedSlot] = useState<string>("10:15 AM");

  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-xl">
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-block size-2 rounded-full bg-chart-2" />
          <span className="text-xs font-medium text-muted-foreground">
            Interactive flow preview
          </span>
        </div>
        <Badge variant="outline" className="font-mono text-[11px]">
          Asia/Kolkata · IST
        </Badge>
      </div>

      <fieldset
        aria-label="Booking flow stages"
        className="mb-5 grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-background/70 p-1"
      >
        {STAGES.map((stage) => {
          const isActive = stage.id === activeStage;
          return (
            <button
              key={stage.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setActiveStage(stage.id)}
              className={cn(
                "relative flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring",
                isActive
                  ? "text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {isActive ? (
                <motion.span
                  layoutId="landing-stage-pill"
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-lg bg-primary"
                />
              ) : null}
              <span className="relative z-10 font-mono text-[11px]">
                {stage.step}.
              </span>
              <span className="relative z-10">{stage.label}</span>
            </button>
          );
        })}
      </fieldset>

      <div className="min-h-56">
        <AnimatePresence mode="wait" initial={false}>
          {activeStage === "pick" ? (
            <motion.div
              key="pick"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between rounded-xl border border-border bg-background/50 px-3.5 py-2.5">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    Consultation Session
                  </p>
                  <p className="text-xs text-muted-foreground">
                    45 min · Buffer protected
                  </p>
                </div>
                <Badge variant="secondary" className="tabular-nums">
                  Thu, 14 Aug
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {SAMPLE_SLOTS.map((slot) => {
                  const isTaken = slot.state === "taken";
                  const isChosen = !isTaken && selectedSlot === slot.time;
                  return (
                    <button
                      key={slot.time}
                      type="button"
                      onClick={() => {
                        if (!isTaken) {
                          setSelectedSlot(slot.time);
                        }
                      }}
                      aria-pressed={isChosen}
                      className={cn(
                        "flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium tabular-nums transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring",
                        isTaken
                          ? "cursor-not-allowed border-border/50 bg-muted/40 text-muted-foreground line-through"
                          : isChosen
                            ? "border-primary bg-primary/15 text-foreground"
                            : "border-border bg-background hover:border-primary/50 hover:bg-muted/60 text-foreground",
                      )}
                    >
                      <span>{slot.time}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {isTaken ? "Held" : isChosen ? "Selected" : "Open"}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
                <span>Selected: {selectedSlot}</span>
                <button
                  type="button"
                  onClick={() => setActiveStage("hold")}
                  className="font-medium text-primary underline-offset-4 transition-colors outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
                >
                  Preview hold lock →
                </button>
              </div>
            </motion.div>
          ) : null}

          {activeStage === "hold" ? (
            <motion.div
              key="hold"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="flex flex-col gap-3.5"
            >
              <div className="rounded-xl border border-primary/40 bg-primary/10 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Lock
                      aria-hidden="true"
                      className="size-3.5 text-primary"
                    />
                    PostgreSQL Exclusion Hold Active
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-xs font-medium text-foreground tabular-nums">
                    <Clock aria-hidden="true" className="size-3 text-chart-3" />
                    14:48 left
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  Window {selectedSlot} is isolated from concurrent visitors
                  while checkout is completed.
                </p>
              </div>

              <div className="grid gap-2 rounded-xl border border-border bg-background/60 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Slot status</span>
                  <span className="font-mono text-foreground">pending</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Overlap guard</span>
                  <span className="font-mono text-chart-2">tstzrange GIST</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Late capture</span>
                  <span className="text-foreground">Auto-refund armed</span>
                </div>
              </div>

              <div className="flex items-center justify-end pt-1 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveStage("confirmed")}
                  className="font-medium text-primary underline-offset-4 transition-colors outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
                >
                  Preview verified confirmation →
                </button>
              </div>
            </motion.div>
          ) : null}

          {activeStage === "confirmed" ? (
            <motion.div
              key="confirmed"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="flex flex-col gap-3.5"
            >
              <div className="flex items-start gap-3 rounded-xl border border-chart-2/40 bg-chart-2/10 p-3.5">
                <CheckCircle2
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-chart-2"
                />
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-semibold text-foreground">
                    Appointment confirmed via signed webhook
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Consultation Session at {selectedSlot} is locked in,
                    reminders are queued, and calendar export is ready.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border border-border bg-background/60 p-3">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <Sparkles
                      aria-hidden="true"
                      className="size-3.5 text-chart-1"
                    />
                    Reminders queued
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Email + WhatsApp scheduled idempotently
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-background/60 p-3">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <CalendarCheck2
                      aria-hidden="true"
                      className="size-3.5 text-chart-2"
                    />
                    RFC 5545 .ics
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Instant calendar invite for operator & calendar apps
                  </p>
                </div>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
}
