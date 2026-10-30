import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div
      aria-busy="true"
      className="flex flex-1 flex-col gap-8 py-10 sm:gap-10 sm:py-14"
    >
      <output className="sr-only">Loading settings</output>

      <div className="flex flex-col items-start gap-3">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-5 w-96 max-w-full" />
      </div>

      <Skeleton className="h-72 w-full" />
      <Skeleton className="h-56 w-full" />
    </div>
  );
}
