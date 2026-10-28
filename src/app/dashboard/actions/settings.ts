"use server";

import * as settings from "@/services/settings";
import type {
  MaintenanceSweepExecution,
  SavedBusinessSettings,
} from "@/services/settings";
import { parseWith, updateBusinessSettingsSchema } from "@/validation";

import { asOwner } from "./guard";
import {
  invalid,
  ok,
  revalidateOwnerArea,
  type ActionOutcome,
} from "./outcome";
