import { and, asc, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db";
import { classifyWriteError } from "@/db/errors";
import { payments } from "@/db/schema";

import type { PaymentRow } from "./payments";

export async function findPaymentById(
  paymentId: string,
  executor: DbExecutor = getDb(),
): Promise<PaymentRow | undefined> {
  const [row] = await executor
    .select()
    .from(payments)
    .where(eq(payments.id, paymentId));

  return row;
}
