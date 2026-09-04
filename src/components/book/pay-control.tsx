"use client";

import { useCallback, useEffect, useState } from "react";

import { RAZORPAY_CHECKOUT_SCRIPT_URL } from "@/config/payments";
import { Button } from "@/components/ui/button";
import {
  checkoutControlFor,
  type CheckoutFailure,
  type CheckoutScriptState,
} from "@/lib/checkout-script";
import { paymentReturnHref } from "@/lib/links";
import type { Checkout } from "@/services/hold";

import { PAY_CONTROL } from "./state-copy";

type RazorpayHandler = { error: { description: unknown } };

type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description: string;
  notes: Record<string, string>;
  handler: (response: unknown) => void;
  "modal.ondismiss": () => void;
  "payment.failed": (failure: RazorpayHandler) => void;
};

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => { open: () => void };
  }
}

function loadCheckoutScript(url: string): Promise<void> {
  if (typeof window !== "undefined" && window.Razorpay !== undefined) {
    return Promise.resolve();
  }

  const existing = document.querySelector<HTMLScriptElement>(
    `script[src="${url}"]`,
  );

  if (existing !== null) {
    return new Promise<void>((resolve, reject) => {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("The checkout script did not load.")),
        { once: true },
      );
    });
  }

  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");

    script.src = url;
    script.async = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => reject(new Error("The checkout script did not load.")),
      { once: true },
    );

    document.head.append(script);
  });
}

export function PayControl({
  checkout,
  businessName,
  serviceName,
  bookingId,
  onResume,
}: {
  checkout: Checkout;
  businessName: string;
  serviceName: string;
  bookingId: string;
  onResume?: (formData: FormData) => void | Promise<void>;
}) {
  const isHosted = checkout.provider === "hosted";
  const [script, setScript] = useState<CheckoutScriptState>({
    state: "waiting",
  });
  const [failure, setFailure] = useState<CheckoutFailure>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (isHosted) {
      return;
    }

    let current = true;

    loadCheckoutScript(RAZORPAY_CHECKOUT_SCRIPT_URL).then(
      () => {
        if (current) {
          setScript({ state: "arrived" });
        }
      },
      (error: unknown) => {
        if (current) {
          setScript({
            state: "failed",
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );

    return () => {
      current = false;
    };
  }, [attempt, isHosted]);

  const onOpen = useCallback(() => {
    if (checkout.provider !== "razorpay") {
      return;
    }

    const Razorpay = window.Razorpay;

    if (Razorpay === undefined) {
      setScript({
        state: "failed",
        reason: "The checkout script loaded but offered no checkout.",
      });

      return;
    }

    const checkoutWindow = new Razorpay({
      key: checkout.keyId,
      amount: checkout.amount,
      currency: checkout.currency,
      order_id: checkout.orderId,
      name: businessName,
      description: serviceName,
      notes: { booking_id: bookingId },
      // One key is deliberately absent from this object, and a case asserts its absence over every file
      // under `src/` rather than trusting this comment: the provider's own name for the three details a
      // customer has already typed into the form above, which the row already stores.
      handler: () => {
        window.location.assign(paymentReturnHref(bookingId));
      },
      "modal.ondismiss": () => {},
      "payment.failed": (reason) => {
        const description = reason?.error?.description;

        setFailure({
          message:
            typeof description === "string" && description.length > 0
              ? description
              : PAY_CONTROL.paymentFailed,
        });
      },
    });

    checkoutWindow.open();
  }, [bookingId, businessName, checkout, serviceName]);

  const onRetry = useCallback(() => {
    setAttempt((previous) => previous + 1);
  }, []);

  if (checkout.provider === "hosted") {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-sm break-words text-muted-foreground">
          {PAY_CONTROL.resumeDescription}
        </p>

        <form action={onResume} className="w-full sm:w-auto">
          <input type="hidden" name="holdId" value={bookingId} />
          <Button
            type="submit"
            size="lg"
            className="w-full sm:w-auto"
            data-pay-control=""
          >
            {PAY_CONTROL.resume}
          </Button>
        </form>
      </div>
    );
  }

  const control = checkoutControlFor(script, failure);
  const sentence =
    script.state === "failed"
      ? PAY_CONTROL.scriptFailed
      : (failure?.message ?? null);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {sentence === null ? null : (
        <p
          aria-live="polite"
          aria-atomic="true"
          className="text-sm break-words text-destructive"
          data-pay-control-message=""
        >
          {sentence}
        </p>
      )}

      <Button
        type="button"
        size="lg"
        className="w-full sm:w-auto"
        disabled={control.kind === "wait"}
        onClick={control.kind === "retry" ? onRetry : onOpen}
        data-pay-control=""
      >
        {control.kind === "wait"
          ? PAY_CONTROL.loading
          : control.kind === "retry"
            ? PAY_CONTROL.retry
            : PAY_CONTROL.open}
      </Button>
    </div>
  );
}
