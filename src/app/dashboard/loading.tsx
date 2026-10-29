import { Skeleton } from "@/components/ui/skeleton";

// This boundary is what lets the page read the session at the top level under Cache Components.
export default function Loading() {
  return (
    <div
      aria-busy="true"
      className="flex flex-1 flex-col gap-10 py-12 sm:gap-14 sm:py-16"
    >
      <output className="sr-only">Loading</output>

      <div className="flex flex-col items-start gap-4">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-10 w-44" />
        <Skeleton className="h-6 w-64 max-w-full" />
      </div>

      <Skeleton className="h-40 w-full" />
    </div>
  );
}
