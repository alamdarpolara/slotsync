"use client";

import { useEffect, useRef } from "react";

import {
  DASHBOARD_AVAILABILITY_PATH,
  DASHBOARD_PATH,
  DASHBOARD_SERVICES_PATH,
  DASHBOARD_SETTINGS_PATH,
} from "@/lib/links";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

function navigateToSection(href: string): void {
  const link = document.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
  if (link) {
    link.click();
    return;
  }
  window.location.assign(href);
}

// Non-visual keyboard navigation chords for operators:
// g then b -> Bookings, g then a -> Availability, g then s -> Services, g then , -> Settings,
// / -> focuses the primary date/search filter on the page if present.
export function OperatorShortcuts() {
  const chordArmedUntilRef = useRef<number>(0);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditableElement(event.target)
      ) {
        return;
      }

      const now = Date.now();
      const key = event.key.toLowerCase();

      if (now <= chordArmedUntilRef.current) {
        chordArmedUntilRef.current = 0;

        if (key === "b") {
          event.preventDefault();
          navigateToSection(DASHBOARD_PATH);
          return;
        }
        if (key === "a") {
          event.preventDefault();
          navigateToSection(DASHBOARD_AVAILABILITY_PATH);
          return;
        }
        if (key === "s") {
          event.preventDefault();
          navigateToSection(DASHBOARD_SERVICES_PATH);
          return;
        }
        if (key === "," || key === "c") {
          event.preventDefault();
          navigateToSection(DASHBOARD_SETTINGS_PATH);
          return;
        }
      }

      if (key === "g") {
        chordArmedUntilRef.current = now + 1200;
        return;
      }

      if (event.key === "/") {
        const primaryInput = document.getElementById("bookings-filter-from");
        if (primaryInput instanceof HTMLElement) {
          event.preventDefault();
          primaryInput.focus();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return null;
}
