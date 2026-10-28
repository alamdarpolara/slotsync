import { Skeleton } from "@/components/ui/skeleton";

export default function AvailabilityLoading() {
  return (
    <div
      aria-busy="true"
      className="flex flex-1 flex-col gap-8 py-10 sm:gap-10 sm:py-14"
    >
      <output className="sr-only">Loading availability</output>

      <div className="flex flex-col items-start gap-3">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-5 w-80 max-w-full" />
      </div>

      <Skeleton className="h-96 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
