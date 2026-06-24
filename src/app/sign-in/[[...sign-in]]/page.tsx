import { SignIn } from "@clerk/nextjs";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { clerkAppearance, isClerkConfigured } from "@/config/clerk";
import { siteConfig } from "@/config/site";
import { bookHref } from "@/lib/links";

export const metadata: Metadata = {
  title: `Sign in — ${siteConfig.name}`,
  robots: { index: false, follow: false },
};

export default function SignInPage() {
  const configured = isClerkConfigured();

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 rounded-md text-sm font-semibold tracking-tight text-foreground transition-opacity outline-none hover:opacity-85 focus-visible:ring-3 focus-visible:ring-ring"
          >
            <span
              aria-hidden="true"
              className="flex size-7 items-center justify-center rounded-lg border border-primary/35 bg-primary/12 text-xs font-bold text-primary"
            >
              S
            </span>
            <span>{siteConfig.name}</span>
          </Link>

          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={bookHref({})}>
                <span>Public booking</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
            <ThemeToggle showLabel />
          </div>
        </div>
      </header>

      <div
        data-sign-in-workspace="true"
        className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6"
      >
        <div className="mb-6 flex max-w-md flex-col items-center gap-1.5 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
            Studio owner console access
          </span>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            Sign in to {siteConfig.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage bookings, studio hours, services, and operating settings.
          </p>
        </div>

        {/* SignIn reads the URL from the request, so it needs a Suspense boundary to prerender. */}
        {configured ? (
          <Suspense
            fallback={
              <div
                aria-busy="true"
                className="flex w-full max-w-md flex-col gap-4"
              >
                <output className="sr-only">Loading</output>
                <Skeleton className="h-96 w-full rounded-2xl" />
              </div>
            }
          >
            <SignIn appearance={clerkAppearance} />
          </Suspense>
        ) : (
          <section className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
            <h2 className="text-base font-semibold text-card-foreground">
              Owner sign-in is not configured
            </h2>
            <p className="text-sm text-muted-foreground">
              Clerk credentials have not been set in this environment. Public
              booking remains available on{" "}
              <Link
                href={bookHref({})}
                className="rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
              >
                {bookHref({})}
              </Link>
              .
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
