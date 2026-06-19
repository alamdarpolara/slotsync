import type { ReactNode } from "react";

// Shared shell for the full-page not-found and error states.
export function StateMessage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center sm:px-6">
      <h1 className="text-3xl font-semibold text-foreground">{title}</h1>
      <p className="max-w-md text-base text-muted-foreground">{description}</p>
      {children ? (
        <div className="flex flex-col items-center gap-3">{children}</div>
      ) : null}
    </div>
  );
}
