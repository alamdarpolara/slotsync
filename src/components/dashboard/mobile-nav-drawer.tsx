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

  if (!hydrated) {
    return null;
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          data-shell-utility="true"
          aria-label="Open navigation menu"
          className="lg:hidden"
        >
          <Menu className="size-4" aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="left"
        className="flex w-[18.5rem] max-w-[88vw] flex-col justify-between gap-5 border-r border-border bg-sidebar p-5 text-sidebar-foreground"
      >
        <div className="space-y-5">
          <SheetHeader className="space-y-1.5 p-0 text-left">
            <div className="flex items-center justify-between gap-2">
              <SheetTitle className="truncate text-base font-semibold text-foreground">
                {studioTitle}
              </SheetTitle>
              <Badge variant={studioClosed ? "destructive" : "default"}>
                {studioClosed ? "Paused" : "Open"}
              </Badge>
            </div>
            <SheetDescription className="text-xs text-muted-foreground">
              {timezoneLabel
                ? `Studio console · ${timezoneLabel}`
                : "Studio owner console"}
            </SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-1">
            {DRAWER_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.key === current;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  data-shell-utility="true"
                  onClick={() => setOpen(false)}
                  className={cn(
                    "flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors",
                    active
                      ? "border-primary/40 bg-primary/12 font-semibold text-foreground"
                      : "border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon
                    className={cn(
                      "size-4 shrink-0",
                      active ? "text-primary" : "text-muted-foreground",
                    )}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate leading-tight">{item.label}</p>
                    <p className="truncate text-[11px] font-normal text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                </Link>
              );
            })}

            <Link
              href={bookHref({})}
              data-shell-utility="true"
              onClick={() => setOpen(false)}
              className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
            >
              <span>Public booking page</span>
              <ArrowUpRight
                className="size-4 text-muted-foreground"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>

        <SidebarStudioPulse timezoneLabel={timezoneLabel} />
      </SheetContent>
    </Sheet>
  );
}
