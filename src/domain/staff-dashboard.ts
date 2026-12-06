/** Staff task names shared by the dashboard and authenticated queue query. */
export const staffTaskQueues = [
  "process",
  "ship",
  "pickup",
  "unpaidPickup",
  "payment",
  "delivery",
  "exceptions",
] as const;
export type StaffTaskQueue = (typeof staffTaskQueues)[number];
export type StaffTaskCounts = Record<StaffTaskQueue, number>;
export const taskLabels: Record<StaffTaskQueue, string> = {
  process: "Process existing orders",
  ship: "Prepare orders to ship",
  pickup: "Paid orders for pickup",
  unpaidPickup: "Unpaid orders for pickup",
  payment: "Follow up payments",
  delivery: "Confirm deliveries",
  exceptions: "Review order exceptions",
};
