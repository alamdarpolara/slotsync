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

