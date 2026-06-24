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
