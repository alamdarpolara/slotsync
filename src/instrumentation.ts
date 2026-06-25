import { readInAppSchedulerGate, type InAppSchedulerGate } from "@/config/env";
import { logger } from "@/lib/logger";

export type RegisterInstrumentationOptions = {
  envOverrides?: Readonly<Record<string, string | undefined>>;
  start?: () => Promise<{ started: boolean }>;
};

