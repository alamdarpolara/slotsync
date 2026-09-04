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
