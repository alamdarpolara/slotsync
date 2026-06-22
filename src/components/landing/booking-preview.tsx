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
