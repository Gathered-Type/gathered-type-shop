export type FulfillmentUndo = {
  actionId: string;
  orderId: string;
  reference: string;
  before: string;
  after: string;
  expiresAt: string;
  customerName?: string;
  books: { productId: string; title: string; quantity: number }[];
};
export const physicalHandoverStates = ["collected", "dispatched", "delivered"];
