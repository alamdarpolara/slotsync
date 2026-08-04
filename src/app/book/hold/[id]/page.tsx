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
