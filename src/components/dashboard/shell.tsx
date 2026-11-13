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

// Signed-out redirects from auth.protect() propagate; only NotOwnerError renders the denial state.
export async function guardDashboardPage(): Promise<OwnerGateResult> {
  try {
    const owner = await requireOwner();

    return { allowed: true, owner };
  } catch (error) {
    if (error instanceof NotOwnerError) {
      return { allowed: false, deniedView: <OwnerAccessDenied /> };
    }

    throw error;
  }
}

export function DashboardShell({
  current,
  title,
  ownerEmail,
  businessName,
  timezoneLabel,
  studioClosed = false,
  headerActions = null,
  accountControl = null,
  children,
}: {
  current: DashboardSection;
  title: string;
  description?: string;
  ownerEmail: string;
  businessName?: string | null;
  timezoneLabel?: string | null;
  studioClosed?: boolean;
  headerActions?: ReactNode;
  accountControl?: ReactNode;
  children: ReactNode;
}) {
  const studioTitle =
    businessName && businessName.trim() !== ""
      ? businessName.trim()
      : siteConfig.name;
  const studioInitial = studioTitle.slice(0, 1).toUpperCase();
  const activeSectionItem =
    DASHBOARD_NAV_ITEMS.find((item) => item.key === current) ??
    DASHBOARD_NAV_ITEMS[0]!;
  const ActiveSectionIcon = activeSectionItem.icon;

  return (
    <div
      data-dashboard-fullscreen="true"
      className="min-h-dvh bg-background text-foreground"
    >
      {/* Keep overlay portals outside the CSS grid so desktop column tracks stay locked */}
      <Toaster />
      <OperatorShortcuts />

      <div className="grid min-h-dvh grid-cols-1 lg:grid-cols-[15.75rem_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
        {/* Region 1: Unified Admin Console Header (Top bar on mobile/tablet; right-column sticky top bar on PC) */}
        <header
          data-admin-header="true"
          className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur-md lg:col-start-2 lg:row-start-1"
        >
          <div className="mx-auto flex min-h-14 w-full max-w-[1600px] items-center justify-between gap-2.5 px-3 py-2 sm:px-6 lg:px-8">
            {/* Left: Mobile Drawer Trigger + Breadcrumb + Studio Operating Posture */}
            <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
              <MobileNavDrawer
                current={current}
                studioTitle={studioTitle}
                timezoneLabel={timezoneLabel}
                studioClosed={studioClosed}
              />

