import { shadcn } from "@clerk/ui/themes";

export { isClerkConfigured } from "./env";

export const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "components",
  variables: {
    colorBackground: "var(--card)",
    colorForeground: "var(--card-foreground)",
    colorInput: "var(--background)",
    colorInputForeground: "var(--foreground)",
    colorMuted: "var(--muted)",
    colorMutedForeground: "var(--muted-foreground)",
    colorNeutral: "var(--foreground)",
    colorPrimary: "var(--primary)",
    colorPrimaryForeground: "var(--primary-foreground)",
    colorDanger: "var(--destructive)",
    colorBorder: "var(--border)",
    colorRing: "var(--ring)",
    fontFamily: "var(--font-jakarta), ui-sans-serif, system-ui, sans-serif",
    borderRadius: "var(--radius)",
  },
  elements: {
    cardBox: "border border-border bg-card text-card-foreground shadow-sm",
    card: "bg-card text-card-foreground shadow-none",
    headerTitle: "text-foreground font-semibold tracking-tight",
    headerSubtitle: "text-muted-foreground",
    socialButtonsBlockButton:
      "border border-border bg-background text-foreground hover:bg-muted",
    socialButtonsBlockButtonText: "text-foreground font-medium",
    dividerLine: "bg-border",
    dividerText: "text-muted-foreground",
    formFieldLabel: "text-foreground font-medium",
    formFieldInput:
      "border border-input bg-background text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
    formButtonPrimary:
      "bg-primary text-primary-foreground hover:bg-primary/90 font-medium shadow-none",
    footerActionText: "text-muted-foreground",
    footerActionLink: "text-primary hover:underline font-medium",
    identityPreviewText: "text-foreground",
    userButtonPopoverCard:
      "border border-border bg-popover text-popover-foreground shadow-md",
    userButtonPopoverActionButton: "text-popover-foreground hover:bg-muted",
    userButtonPopoverActionButtonText: "text-popover-foreground",
    userButtonPopoverActionButtonIcon: "text-muted-foreground",
    userButtonPopoverFooter: "border-t border-border",
  },
} as const;
