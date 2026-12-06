import { pool, transaction } from "../src/server/db";
import { resolveOrderCustomer } from "../src/server/customers";
import { contactIdentity } from "../src/domain/customers";
import { dataTarget } from "./data-target";
const apply = process.argv.includes("--apply");
// Applies to the local beta, or a hosted database named for an authorized cutover.
if (apply) dataTarget();
let eligible = 0,
  linked = 0,
  skipped = 0;
const rows = (
  await pool.query(
    "SELECT id FROM shop.orders WHERE customer_id IS NULL ORDER BY created_at,id",
  )
).rows;
for (const row of rows) {
  await transaction(async (db) => {
    const order = (
      await db.query(
        "SELECT id,customer,locale,customer_id FROM shop.orders WHERE id=$1 FOR UPDATE",
        [row.id],
      )
    ).rows[0];
    if (order.customer_id) return;
    if (!contactIdentity(order.customer || {})) {
      skipped++;
      return;
    }
    eligible++;
    if (!apply) return;
    const id = await resolveOrderCustomer(db, order.customer, order.locale);
    if (id) {
      await db.query("UPDATE shop.orders SET customer_id=$2 WHERE id=$1", [
        order.id,
        id,
      ]);
      linked++;
    }
  });
}
console.log(
  JSON.stringify({
    mode: apply ? "applied" : "dry-run",
    ordersExamined: rows.length,
    eligible,
    linked,
    skippedWithoutContact: skipped,
  }),
);
await pool.end();
