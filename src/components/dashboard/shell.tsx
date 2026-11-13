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

              <div
                aria-hidden="true"
                className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary/35 bg-primary/14 text-xs font-bold text-primary lg:hidden"
              >
                {studioInitial}
              </div>

              <div className="flex min-w-0 items-center gap-1.5 text-sm">
                <span className="hidden max-w-44 truncate font-medium text-muted-foreground sm:inline">
                  {studioTitle}
                </span>
                <span
                  aria-hidden="true"
                  className="hidden text-muted-foreground/60 sm:inline"
                >
                  /
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-muted px-2.5 py-1 text-xs font-semibold text-foreground">
                  <ActiveSectionIcon
                    className="size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="truncate">{activeSectionItem.label}</span>
                </span>
              </div>

              <span
                className={cn(
                  "hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium md:inline-flex",
                  studioClosed
                    ? "border-destructive/40 bg-destructive/12 text-destructive"
                    : "border-primary/35 bg-primary/12 text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    studioClosed ? "bg-destructive" : "bg-primary",
                  )}
                />
                {studioClosed ? "Bookings paused" : "Accepting bookings"}
              </span>

              {timezoneLabel ? (
                <span className="hidden items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground xl:inline-flex">
                  <Globe className="size-3 text-primary" aria-hidden="true" />
                  {timezoneLabel}
                </span>
              ) : null}
            </div>

            {/* Right: Grouped Console Toolbar + Framed Account Capsule */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <CommandPalette />
              <ShareBookingLinkButton />
              <ThemeToggle data-shell-utility="true" showLabel />

              <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-2 py-1">
                <UserRound
                  className="hidden size-3.5 shrink-0 text-muted-foreground sm:inline-block"
                  aria-hidden="true"
                />
                <span
                  title={ownerEmail}
                  className="hidden max-w-36 truncate text-xs font-medium text-foreground xl:inline"
                >
                  {ownerEmail}
                </span>
                {accountControl}
              </div>
            </div>
          </div>
        </header>

        {/* Region 2: Persistent Desktop Rail (PC >=1024px) & Clean Responsive Section Strip (Tablet/Mobile <1024px) */}
        <aside className="border-b border-border bg-sidebar text-sidebar-foreground lg:sticky lg:top-0 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:flex lg:h-dvh lg:flex-col lg:justify-between lg:border-r lg:border-b-0 lg:border-sidebar-border">
          <div className="flex flex-col">
            {/* Desktop Studio Brand Header */}
            <div className="hidden min-h-14 items-center justify-between gap-2.5 border-b border-sidebar-border px-4 py-3 lg:flex">
              <div className="flex min-w-0 items-center gap-2.5">
                <div
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-primary/35 bg-primary/14 text-sm font-bold text-primary"
                >
                  {studioInitial}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
                    {studioTitle}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    Owner workspace
                  </p>
                </div>
              </div>
              <span
                aria-hidden="true"
                title={studioClosed ? "Studio paused" : "Studio active"}
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  studioClosed ? "bg-destructive" : "bg-primary",
                )}
              />
            </div>

            {/* Single semantic <nav> adapting cleanly from horizontal mobile/tablet tabs to vertical desktop rail */}
            <nav
              aria-label="Owner dashboard sections"
              className="mx-auto flex w-full max-w-[1600px] items-center gap-1.5 overflow-x-auto px-3 py-2 sm:px-6 lg:max-w-none lg:flex-col lg:items-stretch lg:gap-1 lg:overflow-visible lg:p-3"
            >
              <p className="hidden px-2.5 pb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase lg:block">
                Workspace
              </p>

              {DASHBOARD_NAV_ITEMS.map((item) => {
                const active = item.key === current;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.key}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring sm:text-sm lg:w-full lg:px-3 lg:py-2",
                      active
                        ? "border-primary/40 bg-primary/14 font-semibold text-foreground shadow-2xs"
                        : "border-transparent text-muted-foreground hover:border-border hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <Icon
                      className={cn(
                        "size-4 shrink-0",
                        active ? "text-primary" : "text-muted-foreground",
                      )}
                      aria-hidden="true"
                    />
                    <span>{item.label}</span>
                  </Link>
                );
              })}

              <div className="my-2 hidden border-t border-sidebar-border lg:block" />

              <Link
                href={bookHref({})}
                className="inline-flex shrink-0 items-center justify-between gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring sm:text-sm lg:w-full"
              >
                <span>Public booking page</span>
                <ArrowUpRight
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Link>
            </nav>
          </div>

          <div className="hidden p-3 lg:block">
            <SidebarStudioPulse timezoneLabel={timezoneLabel} />
          </div>
        </aside>

        {/* Region 3: Main Responsive Workspace */}
        <div className="flex min-w-0 flex-1 flex-col lg:col-start-2 lg:row-start-2">
          <div className="border-b border-border bg-card/70">
            <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
              <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {title}
              </h1>
              {headerActions ? (
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {headerActions}
                </div>
              ) : null}
            </div>
          </div>

          <div className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-6 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
