# Accept payments

The shop uses USD minor units for prices, provider settlement checks and refunds. Cash can also use the configured KHR exchange rate. Confirm that your merchant account can accept USD in your country before offering a provider. Check the fees and settlement rules with the provider. A supported country for buyers does not necessarily support new merchants.

## Choose how to collect

- [Stripe Checkout](https://docs.stripe.com/payments/checkout) opens a hosted card payment page. Check [merchant availability](https://stripe.com/global).
- [PayPal Checkout](https://developer.paypal.com/docs/checkout/) opens PayPal approval. The shop requests capture after checking the approved order. Use an eligible business account.
- ABA PayWay keeps its existing hosted checkout, callback and bank verification.
- For an independent Square, SumUp, Zettle or Mercado Pago terminal, add a receipt label under External payment methods. Bank transfer is also available. A manager verifies the full amount in the provider’s portal and records a unique transaction reference on an eligible unpaid web order under **Other payment**. These presets do not operate card readers or create charges.
- Cash remains available offline on the prepared till. Online POS buttons open the saved order on a connected device. Customers enter their payment details only on the provider page. Never ask for a card number in a staff note.

## Connect your account

1. Add server-only environment settings to the running app. Never use a browser variable. For Stripe set `STRIPE_SECRET_KEY` to a test key outside production. For PayPal use a sandbox application’s `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` and `PAYPAL_ENV=sandbox`. For ABA use the PayWay settings in the setup guide.
2. Restart the app and run the regular minute job with `pnpm jobs:run`. Set the correct public shop URL for each language. Use a test buyer and synthetic order. In **Staff → Settings → Payment options**, select the provider, enter a reason and save. Only configured and enabled methods appear. New Stripe and PayPal connections start disabled.
3. Check the signed-in till and storefront. Rehearse successful approval, cancellation, a closed tab, repeated status checks, and refund recording. The payment return page is never proof of payment. Wait for the saved order to show confirmed. Only hand over goods after checking the order and any exceptions.
4. With the owner’s approval, use the matching live credentials and set `PAYPAL_ENV=production` for live PayPal. Production uses live Stripe keys only. Each organization has its own merchant account. Hosting subscription payments remain separate.

## Operations

The order page and the minute job retrieve payment status directly from the provider. Keep that job running even after disabling new checkouts. Disabling a provider does not cancel an already opened payment page. Resolve pending transactions before rotating credentials or changing merchant accounts. Check the merchant dashboard if a session expires or a payment arrives after the reservation. Never retry an uncertain charge with another method until reconciled.

Process refunds in the merchant portal first. Record the refund reference in the shop and review stock separately. Automatic refunds, currency conversion, physical reader control and dispute synchronization are outside this integration.
