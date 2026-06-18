"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ThemeToggleProps = {
  className?: string;
  showLabel?: boolean;
  "data-shell-utility"?: "true";
};

export function ThemeToggle({
  className,
  showLabel = false,
  ...props
}: ThemeToggleProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const isLight = resolvedTheme === "light";

  return (
    <Button
      type="button"
      variant="outline"
      size={showLabel ? "sm" : "icon-sm"}
      aria-label="Toggle color theme"
      title={isLight ? "Switch to dark theme" : "Switch to light theme"}
      onClick={() => setTheme(isLight ? "dark" : "light")}
      className={cn("text-foreground", className)}
      {...props}
    >
      <Sun className="size-4 text-amber-400 light:hidden" aria-hidden="true" />
      <Moon
        className="hidden size-4 text-slate-700 light:inline-block"
        aria-hidden="true"
      />
      {showLabel ? (
        <>
          <span className="text-xs font-medium light:hidden">Dark</span>
          <span className="hidden text-xs font-medium light:inline">Light</span>
        </>
      ) : null}
    </Button>
  );
}
