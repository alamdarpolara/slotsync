import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div
      aria-busy="true"
      className="flex flex-1 flex-col gap-8 py-8 sm:gap-10 sm:py-12"
    >
      <output className="sr-only">Loading</output>

      <div className="flex flex-col items-start gap-3 border-b border-border/70 pb-6">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-5 w-80 max-w-full" />
        <div className="flex gap-2 pt-1">
          <Skeleton className="h-7 w-28 rounded-full" />
          <Skeleton className="h-7 w-28 rounded-full" />
          <Skeleton className="h-7 w-28 rounded-full" />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <Skeleton className="h-80 w-full rounded-2xl lg:col-span-4" />
        <Skeleton className="h-80 w-full rounded-2xl lg:col-span-4" />
        <Skeleton className="h-80 w-full rounded-2xl lg:col-span-4" />
      </div>
    </div>
  );
}
