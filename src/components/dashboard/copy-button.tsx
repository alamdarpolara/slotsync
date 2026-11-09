"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      data-copy-button=""
      onClick={handleCopy}
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      className="shrink-0 font-sans text-xs text-muted-foreground hover:text-foreground"
    >
      {copied ? (
        <>
          <Check aria-hidden="true" className="size-3" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy aria-hidden="true" className="size-3" />
          <span>Copy</span>
        </>
      )}
    </Button>
  );
}
