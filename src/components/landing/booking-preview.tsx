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
