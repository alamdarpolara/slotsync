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

export default function HomePage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-12 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex size-8 items-center justify-center rounded-xl border border-primary/40 bg-primary/14 font-heading text-sm font-bold text-primary">
            S
          </span>
          <span className="font-heading text-base font-semibold tracking-tight text-foreground">
            {siteConfig.name}
          </span>
        </div>

        <nav
          aria-label="Primary"
          className="flex flex-wrap items-center gap-2 sm:gap-2.5"
        >
          <ThemeToggle />
          <Button asChild variant="ghost" size="sm">
            <Link href={DASHBOARD_PATH}>Operator console</Link>
          </Button>
          <Button asChild size="sm">
            <Link href={bookHref({})}>
              <span>Book now</span>
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </Link>
          </Button>
        </nav>
      </header>

      <section
        aria-labelledby="home-hero-heading"
        className="grid items-center gap-10 lg:grid-cols-12 lg:gap-10"
      >
        <div className="flex flex-col gap-5 lg:col-span-6">
          <Badge variant="outline" className="w-fit gap-1.5 px-3 py-1">
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-primary"
            />
            <span>Online Appointment Scheduling</span>
          </Badge>

          <h1
            id="home-hero-heading"
            className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl lg:leading-[1.08]"
          >
            Effortless scheduling with conflict-free time slots.
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            Pick a service, reserve an open slot in real time, and confirm your
            appointment in seconds.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button asChild size="lg">
              <Link href={bookHref({})}>
                <span>Book an appointment</span>
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link href={DASHBOARD_PATH}>Operator console</Link>
            </Button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <BookingPreview />
        </div>
      </section>

      <section
        aria-labelledby="workflow-heading"
        className="flex flex-col gap-4 border-t border-border pt-8"
      >
        <h2
          id="workflow-heading"
          className="text-lg font-semibold tracking-tight text-foreground"
        >
          How booking works
        </h2>

        <div className="grid gap-4 md:grid-cols-3">
          {WORKFLOW_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="flex items-start gap-3.5 rounded-2xl border border-border bg-card p-4 shadow-2xs"
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-secondary text-primary">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-foreground">
                    {item.title}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {item.summary}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
