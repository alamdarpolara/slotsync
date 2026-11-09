"use client";

import {
  ArrowUpRight,
  CalendarDays,
  Clock,
  Layers,
  Menu,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  bookHref,
  DASHBOARD_AVAILABILITY_PATH,
  DASHBOARD_PATH,
  DASHBOARD_SERVICES_PATH,
  DASHBOARD_SETTINGS_PATH,
} from "@/lib/links";
import { cn } from "@/lib/utils";

import type { DashboardSection } from "./shell";
import { SidebarStudioPulse } from "./sidebar-pulse";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

const DRAWER_ITEMS: ReadonlyArray<{
  key: DashboardSection;
  label: string;
  description: string;
  href: string;
  icon: typeof CalendarDays;
}> = [
  {
    key: "bookings",
    label: "Bookings",
    description: "Appointments, revenue & exports",
    href: DASHBOARD_PATH,
    icon: CalendarDays,
  },
  {
    key: "availability",
    label: "Availability",
    description: "Weekly hours & studio closures",
    href: DASHBOARD_AVAILABILITY_PATH,
    icon: Clock,
  },
  {
    key: "services",
    label: "Services",
    description: "Durations, buffers & pricing",
    href: DASHBOARD_SERVICES_PATH,
    icon: Layers,
  },
  {
    key: "settings",
    label: "Settings",
    description: "Studio status, rules & notifications",
    href: DASHBOARD_SETTINGS_PATH,
    icon: SlidersHorizontal,
  },
];

export function MobileNavDrawer({
  current,
  studioTitle,
  timezoneLabel,
  studioClosed = false,
}: {
  current: DashboardSection;
  studioTitle: string;
  timezoneLabel?: string | null;
  studioClosed?: boolean;
}) {
  const hydrated = useIsHydrated();
  const [open, setOpen] = useState(false);

