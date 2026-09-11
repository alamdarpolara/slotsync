import { AlertCircle, CheckCircle2, Clock, RotateCcw } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BookingStepper } from "@/components/book/booking-stepper";
import { paymentReturnCopyFor } from "@/components/book/state-copy";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { bookHref } from "@/lib/links";
import {
  readPaymentReturn,
  type PaymentReturnState,
} from "@/services/payments/return";

function statusIconFor(state: PaymentReturnState) {
  switch (state) {
    case "confirmed":
      return (
        <CheckCircle2 aria-hidden="true" className="size-5 text-chart-2" />
      );
    case "confirming":
      return <Clock aria-hidden="true" className="size-5 text-chart-3" />;
    case "refunded":
    case "refund_required":
      return <RotateCcw aria-hidden="true" className="size-5 text-chart-4" />;
    case "unpaid":
      return (
        <AlertCircle
          aria-hidden="true"
          className="size-5 text-muted-foreground"
        />
      );
  }
}

export default async function PaymentReturnPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await readPaymentReturn(id);

  if (!result) notFound();

  const copy = paymentReturnCopyFor(result.state);

  return (
    <div className="mx-auto flex min-h-svh w-full max-w-2xl flex-col justify-center gap-6 px-4 py-12">
      <BookingStepper currentStep={3} />

      <Card className="w-full shadow-lg" data-return-state={result.state}>
        <CardHeader className="gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex size-9 items-center justify-center rounded-xl border border-border bg-background">
              {statusIconFor(result.state)}
            </span>
            <Badge variant="outline" className="font-mono text-[11px]">
              {result.state.replace(/_/g, " ")}
            </Badge>
          </div>
          <h1 className="font-heading text-xl font-semibold text-foreground">
            {copy.title}
          </h1>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-card-foreground">
            {copy.description}
          </p>
          {result.state === "unpaid" ? (
            <Link
              className="inline-flex w-fit items-center text-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
              href={bookHref({})}
            >
              Return to booking
            </Link>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
