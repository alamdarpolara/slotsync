import { Skeleton } from "@/components/ui/skeleton";

export default function BookingDetailLoading() {
  return (
    <div
      aria-busy="true"
      className="flex flex-1 flex-col gap-6 py-8 sm:gap-8 sm:py-12"
    >
      <output className="sr-only">Loading booking detail</output>

      <div className="flex flex-col items-start gap-3">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-5 w-72 max-w-full" />
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Skeleton className="h-52 w-full" />
        <Skeleton className="h-52 w-full" />
      </div>

      <Skeleton className="h-44 w-full" />
    </div>
  );
}
