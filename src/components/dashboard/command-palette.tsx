"use client";

import { Command } from "cmdk";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  Clock,
  Copy,
  Layers,
  Moon,
  Search,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  bookHref,
  DASHBOARD_AVAILABILITY_PATH,
  DASHBOARD_PATH,
  DASHBOARD_SERVICES_PATH,
  DASHBOARD_SETTINGS_PATH,
} from "@/lib/links";

function openHref(href: string): void {
  const matchingAnchor = document.querySelector<HTMLAnchorElement>(
    `a[href="${href}"]`,
  );
  if (matchingAnchor && !matchingAnchor.hasAttribute("download")) {
    matchingAnchor.click();
    return;
  }
  window.location.assign(href);
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const runAction = useCallback((fn: () => void) => {
    setOpen(false);
    fn();
  }, []);

  const copyPublicBookingUrl = useCallback(async () => {
    const url = `${window.location.origin}${bookHref({})}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Public booking link copied to clipboard");
    } catch {
      toast.error("Unable to copy booking link");
    }
  }, []);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-shell-utility="true"
        onClick={() => setOpen(true)}
        aria-label="Open command palette"
        className="gap-2 bg-background text-muted-foreground hover:text-foreground"
      >
        <Search className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <span className="hidden text-xs sm:inline">Quick jump</span>
        <kbd className="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground md:inline-block">
          ⌘K
        </kbd>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg overflow-hidden border-border bg-popover p-0 text-popover-foreground shadow-xl">
          <DialogHeader className="sr-only">
            <DialogTitle>Owner command palette</DialogTitle>
            <DialogDescription>
              Jump between studio sections, copy your booking link, or switch
              themes.
            </DialogDescription>
          </DialogHeader>
          <Command className="flex w-full flex-col overflow-hidden bg-transparent">
            <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-3 pr-10">
              <Search
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <Command.Input
                placeholder="Jump to a section or run an operator command…"
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                ESC
              </kbd>
            </div>

            <Command.List className="max-h-80 overflow-y-auto p-2">
              <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
                No matching studio commands found.
              </Command.Empty>

              <Command.Group
                heading="Navigate"
                className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:uppercase"
              >
                <CommandItemRow
                  onSelect={() => runAction(() => openHref(DASHBOARD_PATH))}
                  icon={<CalendarDays className="size-4 text-primary" />}
                  label="Bookings & revenue analytics"
                  shortcut="G B"
                />
                <CommandItemRow
                  onSelect={() =>
                    runAction(() => openHref(DASHBOARD_AVAILABILITY_PATH))
                  }
                  icon={<Clock className="size-4 text-primary" />}
                  label="Weekly availability & studio closures"
                  shortcut="G A"
                />
                <CommandItemRow
                  onSelect={() =>
                    runAction(() => openHref(DASHBOARD_SERVICES_PATH))
                  }
                  icon={<Layers className="size-4 text-primary" />}
                  label="Services catalogue & pricing"
                  shortcut="G S"
                />
                <CommandItemRow
                  onSelect={() =>
                    runAction(() => openHref(DASHBOARD_SETTINGS_PATH))
                  }
                  icon={<SlidersHorizontal className="size-4 text-primary" />}
                  label="Studio settings & temporary closure"
                  shortcut="G ,"
                />
                <CommandItemRow
                  onSelect={() => runAction(() => openHref(bookHref({})))}
                  icon={<ArrowUpRight className="size-4 text-primary" />}
                  label="Open live public booking page (/book)"
                />
              </Command.Group>

              <Command.Separator className="my-1.5 h-px bg-border" />

              <Command.Group
                heading="Quick actions"
                className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:uppercase"
              >
                <CommandItemRow
                  onSelect={() => runAction(() => void copyPublicBookingUrl())}
                  icon={<Copy className="size-4 text-muted-foreground" />}
                  label="Copy public booking link to clipboard"
                />
                <CommandItemRow
                  onSelect={() =>
                    runAction(() =>
                      setTheme(resolvedTheme === "light" ? "dark" : "light"),
                    )
                  }
                  icon={
                    resolvedTheme === "light" ? (
                      <Moon className="size-4 text-muted-foreground" />
                    ) : (
                      <Sun className="size-4 text-amber-500" />
                    )
                  }
                  label={
                    resolvedTheme === "light"
                      ? "Switch interface to dark theme"
                      : "Switch interface to light theme"
                  }
                />
              </Command.Group>
            </Command.List>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CommandItemRow({
  icon,
  label,
  shortcut,
  onSelect,
}: {
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-sm text-foreground transition-colors select-none data-[selected=true]:bg-muted data-[selected=true]:text-foreground"
    >
      <span className="flex items-center gap-2.5">
        {icon}
        <span>{label}</span>
      </span>
      {shortcut ? (
        <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          {shortcut}
        </kbd>
      ) : null}
    </Command.Item>
  );
}

export function ShareBookingLinkButton() {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const url = `${window.location.origin}${bookHref({})}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Public booking URL copied");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy public booking URL");
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-shell-utility="true"
      onClick={() => void handleCopy()}
      aria-label="Copy public booking link"
      className="gap-1.5"
    >
      {copied ? (
        <Check className="size-3.5 text-primary" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5 text-muted-foreground" aria-hidden="true" />
      )}
      <span className="hidden text-xs md:inline">
        {copied ? "Copied" : "Share /book"}
      </span>
    </Button>
  );
}
