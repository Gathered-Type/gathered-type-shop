import brand from "@/server/installation.json";
import { scheduleSupportReports, sendSupportReport } from "./support-finance";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ShopMailError } from "./mail";
import { sendShopEmail, staffNotificationEmail } from "./email-delivery";
import { pool, transaction } from "./db";
import { expireReservations, orderToken } from "./commerce";
import { reconcile } from "./payway";
import { storefrontOrderUrl } from "./storefront-urls";
import { orderEmail } from "./order-email";
import { staffOrderEmail } from "./staff-order-email";
import { runMarketingJobs } from "./marketing";
import { runGhostJobs } from "./ghost";
import { shopPickupContact } from "./receipts";
import { considerScheduledBackup } from "./database-backup";
export async function runJobs() {
  try {
    considerScheduledBackup();
  } catch {
    /* A backup check must not stop mail, payments or the other jobs. */
  }
  await expireReservations();
  await scheduleSupportReports();
  await pool.query(
    "DELETE FROM shop.rate_limits WHERE until < now() - interval '1 day'",
  );
  const results = [];
  for (let i = 0; i < 25; i++) {
    const job = await transaction(async (db) => {
      const { rows } = await db.query(
        "SELECT * FROM shop.outbox WHERE state='pending' AND next_at<=now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1",
      );
      if (!rows[0]) return null;
      await db.query(
        "UPDATE shop.outbox SET next_at=now()+interval '5 minutes',tries=tries+1 WHERE id=$1",
        [rows[0].id],
      );
      return rows[0];
    });
    if (!job) break;
    let emailOutcome: "accepted" | "skipped" | undefined;
    let skipReason: string | undefined;
    try {
      if (job.kind === "support-report-email")
        await sendSupportReport(job.data.reportId);
      else if (job.kind === "payment-check")
        await reconcile(job.data.attemptId);
      else if (job.kind === "order-email" || job.kind === "staff-order-email") {
        const o = (
          await pool.query("SELECT * FROM shop.orders WHERE id=$1", [
            job.data.orderId,
          ])
        ).rows[0];
        if (!o) throw Error("The email's order record is missing");
        emailOutcome = "skipped";
        const event = job.data.event as string;
        const offerVersion = /^sponsorship-offer-(\d+)$/.exec(event)?.[1];
        const stale =
          (offerVersion &&
            (o.sponsorship?.version !== Number(offerVersion) ||
              o.sponsorship?.status !== "offered")) ||
          (event === "sponsorship-requested" &&
            o.sponsorship?.status !== "pending") ||
          (event === "sponsorship-confirmed" &&
            o.sponsorship?.status !== "accepted");
        skipReason = stale ? "superseded" : "no-email";
        // Imported offline customer data is evidence, not an SMTP address object.
        if (job.kind === "staff-order-email") {
          // Old unpaid alerts must not follow a payment, refund or cancellation.
          const obsolete =
            stale ||
            o.state === "cancelled" ||
            (event === "placed" &&
              o.payment !== "unpaid" &&
              o.quote.total > 0) ||
            (event === "paid" && o.payment !== "confirmed");
          if (!obsolete)
            await sendShopEmail({
              messageId: `<${job.dedupe}@${brand.site.messageDomain}>`,
              to: await staffNotificationEmail(),
              ...(z.email().safeParse(o.customer.email).success
                ? { replyTo: o.customer.email }
                : {}),
              ...staffOrderEmail(o, event),
            });
        } else if (!stale && z.email().safeParse(o.customer.email).success) {
          // Avoid rendering while deliberately paused; sendShopEmail rechecks
          // the route to cover a settings change during generation.
          const delivery = (
            await pool.query(
              "SELECT active_provider FROM shop.email_delivery_settings WHERE id=true",
            )
          ).rows[0];
          if (!delivery || delivery.active_provider === "none")
            throw new ShopMailError("delivery_disabled");
          const url = storefrontOrderUrl(o, orderToken(o.id));
          // Ordinary API requests and skipped email jobs do not load PDF/font libraries.
          const { receiptPdf, receiptDocumentKind } =
            await import("./receipt-pdf");
          const pdf = await receiptPdf(o, url);
          const mail = orderEmail(
            o,
            event,
            url,
            job.data.sponsorshipEmail,
            await shopPickupContact(),
          );
          await sendShopEmail({
            messageId: `<${job.dedupe}@${brand.site.messageDomain}>`,
            to: o.customer.email,
            ...mail,
            attachments: [
              {
                filename: `${receiptDocumentKind(o)}-${o.reference.replace(/[^A-Za-z0-9_-]/g, "_")}.pdf`,
                content: pdf,
                contentType: "application/pdf",
                contentDisposition: "attachment",
              },
              ...mail.attachments,
            ],
          });
          emailOutcome = "accepted";
        }
      } else throw Error("Unknown job kind");
      if (job.kind === "order-email" && emailOutcome) {
        await pool.query(
          "UPDATE shop.outbox SET state='done',error=NULL,data=jsonb_set(data,'{delivery}',jsonb_build_object('outcome',$2::text,'processedAt',now(),'reason',$3::text)) WHERE id=$1",
          [
            job.id,
            emailOutcome,
            emailOutcome === "skipped" ? skipReason : null,
          ],
        );
      } else
        await pool.query(
          "UPDATE shop.outbox SET state='done',error=NULL WHERE id=$1",
          [job.id],
        );
      results.push({ id: job.id, ok: true });
    } catch (error) {
      if (
        error instanceof ShopMailError &&
        error.code === "delivery_disabled"
      ) {
        await pool.query(
          "UPDATE shop.outbox SET tries=GREATEST(0,tries-1),next_at=now()+interval '1 minute',error='Shop email delivery is paused in Staff Settings' WHERE id=$1",
          [job.id],
        );
      } else
        await pool.query(
          "UPDATE shop.outbox SET state=CASE WHEN tries>=10 THEN 'failed' ELSE 'pending' END,next_at=now()+interval '5 minutes',error='Delivery/verification failed; review configuration and retry' WHERE id=$1",
          [job.id],
        );
      results.push({ id: job.id, ok: false });
    }
  }
  const attempts = await pool.query(
    "SELECT id FROM shop.attempts WHERE provider IN ('payway','stripe','paypal') AND state='pending' AND next_check_at<=now() ORDER BY next_check_at LIMIT 10",
  );
  for (const a of attempts.rows) {
    try {
      await reconcile(a.id);
    } catch {
      /* visible pending attempt; next worker retries */
    }
  }
  try {
    await runMarketingJobs(async (message, dedupe) => {
      await sendShopEmail({
        messageId: `<${dedupe}@${brand.site.messageDomain}>`,
        ...message,
      });
    });
  } catch {
    console.warn("Marketing processing deferred; review the integration queue");
  }
  try {
    await runGhostJobs();
  } catch {
    console.warn("Ghost processing deferred; review Ghost settings");
  }
  return results;
}
