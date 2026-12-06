import { getPayload } from "payload";
import config from "../src/payload.config";
import { pool } from "../src/server/db";
const payload = await getPayload({ config });
const email = process.env.BOOTSTRAP_EMAIL,
  password = process.env.BOOTSTRAP_PASSWORD;
if (!email || !password || password.length < 14)
  throw Error("Set bootstrap email and a password of at least 14 characters");
const old = await payload.find({ collection: "users", limit: 1 });
if (!old.totalDocs) {
  await payload.create({
    collection: "users",
    data: { email, password, name: "Shop administrator", role: "admin" },
  });
  console.log(
    "Created initial administrator from BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD. Change the password after signing in.",
  );
} else console.log("Existing users retained; no passwords changed.");
await pool.end();
await Promise.race([
  payload.destroy(),
  new Promise((r) => setTimeout(r, 2000)),
]);
process.exit(0);
