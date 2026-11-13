"use client";

import { Command, Radio } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

function formatLiveZoneClock(timezone: string, instant: Date): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(instant);
  } catch {
    return instant.toISOString().slice(11, 19);
  }
}
