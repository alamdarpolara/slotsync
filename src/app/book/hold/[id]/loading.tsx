import { Skeleton } from "@/components/ui/skeleton";

// The boundary that lets the page read its own address and the row it names at the top level under
// Cache Components: without one, a dynamic segment outside Suspense cannot be prerendered and the
// build refuses the route.
//
// Shaped like the card that will replace it — a heading, one line of the hold's own clock, and a panel
// of the same width — so the page does not move when the answer arrives. Deliberately no number and no
// clock in the fallback: a skeleton that showed a time would be a time the page had not read yet.
export default function Loading() {
  return (
    <div
      aria-busy="true"
      className="flex flex-1 flex-col gap-10 py-12 sm:gap-14 sm:py-16"
    >
      <output className="sr-only">Loading</output>

      <div className="flex flex-col items-start gap-4">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-10 w-32" />
        <Skeleton className="h-6 w-64 max-w-full" />
      </div>

      <Skeleton className="h-72 w-full max-w-md" />
    </div>
  );
}
