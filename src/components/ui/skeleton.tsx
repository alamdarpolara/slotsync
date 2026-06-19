import { cn } from "@/lib/utils";

// The pulse is decoration for a wait the visitor is already being told about, so it is the first
// thing to give up when the operating system asks for less movement. Without this the loading
// boundary animates forever for a visitor who has said they do not want it to, and nothing on the
// page depends on the animation to mean anything.
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "animate-pulse motion-reduce:animate-none rounded-md bg-muted",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
