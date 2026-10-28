"use server";

import * as catalogue from "@/services/services";
import type { DeletedService, ServiceRow } from "@/services/services";
import {
  createServiceSchema,
  deleteServiceSchema,
  parseWith,
  toggleServiceActiveSchema,
  updateServiceSchema,
} from "@/validation";

import { asOwner } from "./guard";
import {
  invalid,
  ok,
  revalidateOwnerArea,
  type ActionOutcome,
} from "./outcome";
