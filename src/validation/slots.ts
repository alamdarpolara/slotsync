import * as z from "zod";

import { localDateSchema } from "./availability";
import { serviceIdSchema } from "./services";

// One read, one answer: which slots a customer could book for this service on this local date.
export const slotsQuerySchema = z.object({
  serviceId: serviceIdSchema,
  date: localDateSchema,
});

export type SlotsQuery = z.infer<typeof slotsQuerySchema>;
