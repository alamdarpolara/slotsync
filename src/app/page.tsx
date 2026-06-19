import { ArrowRight, CalendarCheck2, Clock, Sparkles } from "lucide-react";
import Link from "next/link";

import { BookingPreview } from "@/components/landing/booking-preview";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { siteConfig } from "@/config/site";
import { bookHref, DASHBOARD_PATH } from "@/lib/links";

const WORKFLOW_STEPS = [
  {
    icon: Sparkles,
    title: "1. Choose a service",
    summary: "Transparent duration and upfront pricing.",
  },
  {
    icon: Clock,
    title: "2. Hold a slot",
    summary: "Instant reservation lock while you enter your details.",
  },
  {
    icon: CalendarCheck2,
    title: "3. Confirm online",
    summary: "Verified checkout and automatic reminders.",
  },
] as const;
