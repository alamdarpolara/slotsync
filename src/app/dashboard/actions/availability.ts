"use server";

import * as availability from "@/services/availability";
import type {
  AddedExceptionBlock,
  RemovedExceptionBlock,
  WeeklyHoursRow,
} from "@/services/availability";
import {
  exceptionBlockSchema,
  exceptionIdSchema,
  parseWith,
  updateExceptionBlockSchema,
  updateWeeklyHoursSchema,
} from "@/validation";

