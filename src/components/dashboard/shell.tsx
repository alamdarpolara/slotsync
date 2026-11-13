import {
  ArrowUpRight,
  CalendarDays,
  Clock,
  Globe,
  Layers,
  SlidersHorizontal,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { StateMessage } from "@/components/state-message";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { siteConfig } from "@/config/site";
import {
  bookHref,
  DASHBOARD_AVAILABILITY_PATH,
  DASHBOARD_PATH,
  DASHBOARD_SERVICES_PATH,
  DASHBOARD_SETTINGS_PATH,
} from "@/lib/links";
import { cn } from "@/lib/utils";
import { NotOwnerError, requireOwner, type Owner } from "@/services/owner";

import { CommandPalette, ShareBookingLinkButton } from "./command-palette";
import { MobileNavDrawer } from "./mobile-nav-drawer";
import { OperatorShortcuts } from "./operator-shortcuts";
import { SidebarStudioPulse } from "./sidebar-pulse";

export type DashboardSection =
  "bookings" | "availability" | "services" | "settings";

export const DASHBOARD_NAV_ITEMS: ReadonlyArray<{
  key: DashboardSection;
  label: string;
  href: string;
  icon: LucideIcon;
}> = [
  {
    key: "bookings",
    label: "Bookings",
    href: DASHBOARD_PATH,
    icon: CalendarDays,
  },
  {
    key: "availability",
    label: "Availability",
    href: DASHBOARD_AVAILABILITY_PATH,
    icon: Clock,
  },
  {
    key: "services",
    label: "Services",
    href: DASHBOARD_SERVICES_PATH,
    icon: Layers,
  },
  {
    key: "settings",
    label: "Settings",
    href: DASHBOARD_SETTINGS_PATH,
    icon: SlidersHorizontal,
  },
];

export type OwnerGateResult =
  { allowed: true; owner: Owner } | { allowed: false; deniedView: ReactNode };

export function OwnerAccessDenied() {
  return (
    <StateMessage
      title="Not the owner"
      description="You are signed in, but this dashboard belongs to a single business and your account is not its owner."
    >
      <Button asChild>
        <Link href="/">Back to the home page</Link>
      </Button>
    </StateMessage>
  );
}
