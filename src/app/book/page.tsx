import { Megaphone, PauseCircle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { SmartBookingConcierge } from "@/components/book/booking-concierge";
import { BookingStepper } from "@/components/book/booking-stepper";
import { DateNavigator } from "@/components/book/date-navigator";
import { DayNotice } from "@/components/book/day-notice";
import { BookingGithubCalendar } from "@/components/book/github-availability-calendar";
import { RefusalNotice } from "@/components/book/refusal-notice";
import { ServicePicker } from "@/components/book/service-picker";
import { SlotList } from "@/components/book/slot-list";
import { BookingWorkspaceShell } from "@/components/book/slot-picker-client";
import { copyFor, noticeCopyFor } from "@/components/book/state-copy";
