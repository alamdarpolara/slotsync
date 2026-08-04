import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { BookingStepper } from "@/components/book/booking-stepper";
import { HoldCard } from "@/components/book/hold-card";
import { PayControl } from "@/components/book/pay-control";
import { PayStep } from "@/components/book/pay-step";
import { RefusalNotice } from "@/components/book/refusal-notice";
import {
  holdCopyFor,
  noticeCopyFor,
  payNoticeCopyFor,
} from "@/components/book/state-copy";
import { StateMessage } from "@/components/state-message";
import { Card, CardContent } from "@/components/ui/card";
import { readPaySubmission } from "@/lib/pay-submission";
import { readHoldPage } from "@/services/hold";
import { readHoldId, readLimitedFlag, readPayNotice } from "@/validation";

import { pay } from "../../actions/pay";
import { release } from "../../actions/release";
import { resumePayment } from "../../actions/resume";

export const metadata: Metadata = {
  title: "Your hold",
  description: "The time that was chosen, and the hold on it.",
  robots: { index: false, follow: false },
};

type HoldRouteProps = Readonly<{
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>;

export default async function HoldPage({
  params,
  searchParams,
}: HoldRouteProps) {
  await connection();

  const { id } = await params;
  const read = readHoldId(id);

  if (read.status !== "usable") {
    notFound();
  }

  const page = await readHoldPage(read);

  if (page.state === "unknown") {
    notFound();
  }

  if (page.state === "not_configured") {
    const copy = holdCopyFor(page.state);

    return <StateMessage title={copy.title} description={copy.description} />;
  }

  const live = page.state === "live" ? page : null;
  const query = await searchParams;
  const notice = live === null ? null : readPayNotice(query.pay);
  const limited =
    live !== null && notice === null && readLimitedFlag(query.limited);

  const refusal = notice
    ? payNoticeCopyFor(notice)
    : limited
      ? noticeCopyFor("too_many_attempts")
      : null;

  const submission =
    live === null ? null : readPaySubmission(await cookies(), read.id);

  // When a hosted order already exists on a live hold and no form refusal needs editing, the
  // Resume payment control is the primary action so the customer is not forced back through PayStep.
  const hasHostedResume =
    live !== null &&
    live.checkout?.provider === "hosted" &&
    submission === null;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-10 px-4 py-12 sm:gap-14 sm:px-6 sm:py-16 lg:px-8">
      <header className="flex flex-col gap-4">
        <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">
          {page.business.name}
        </p>
        <h1 className="text-4xl font-semibold text-foreground">Your hold</h1>
        <p className="max-w-prose text-lg text-muted-foreground">
          The time that was chosen, and the hold on it.
        </p>
        <BookingStepper currentStep={2} />
      </header>

      <HoldCard hold={page} holdId={read.id} action={release} />

      {refusal ? <RefusalNotice copy={refusal} /> : null}

      {live && !hasHostedResume ? (
        <PayStep
          hold={live}
          holdId={read.id}
          submission={submission}
          action={pay}
        />
      ) : null}

      {live?.checkout ? (
        <Card>
          <CardContent>
            <PayControl
              checkout={live.checkout}
              businessName={live.business.name}
              serviceName={live.hold.serviceName}
              bookingId={read.id}
              onResume={resumePayment}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
