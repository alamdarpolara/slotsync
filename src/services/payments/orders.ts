import { getDb, type DbExecutor } from "@/db";
import { DbConflictError } from "@/db/errors";
import { expireStaleHolds } from "@/db/queries/bookings";
import {
  beginPaymentInsert,
  failPaymentClaim,
  findLivePaymentByBooking,
  getPayableBooking,
  insertPaymentClaim,
  recordProviderOrder,
  storeCustomerDetails,
  undoPaymentInsert,
  type PaymentRow,
} from "@/db/queries/payments";
import { customerDetailsSchema } from "@/validation/customer";
import { toIssues, type ValidationIssue } from "@/validation/result";
