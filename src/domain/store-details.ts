import { z } from "zod";
import { receiptIdentitySchema } from "./receipts";
import { defaultOfficeHours } from "./pickup";

// Public pickup information uses today's settings. Receipt snapshots continue
// to use receiptIdentitySchema and never acquire changing opening hours.
export const storeDetailsSchema = receiptIdentitySchema.extend({
  officeHoursEn: z
    .string()
    .trim()
    .max(1000)
    .default(defaultOfficeHours.officeHoursEn),
  officeHoursKm: z
    .string()
    .trim()
    .max(1000)
    .default(defaultOfficeHours.officeHoursKm),
});
