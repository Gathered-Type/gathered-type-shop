import brand from "@/domain/brand.json";
import type { Locale } from "@/domain/types";
import { donationText } from "@/domain/donation";
import type { CommerceLocale } from "@/domain/storefront-localization";
import { words } from "./i18n";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { RequiredKey } from "./ui/form";
import { Skeleton, SkeletonText } from "./ui/loading";

export function SelectionSkeleton() {
  return (
    <div className="cart-layout">
      <div className="cart-list">
        <div className="cart-item">
          <Skeleton kind="block" width={100} height={100} />
          <div className="ui-skeleton-form">
            <Skeleton kind="title" width="75%" />
            <Skeleton width="45%" />
            <Skeleton kind="button" width={126} />
            <Skeleton width="40%" />
            <Skeleton kind="button" width={175} />
            <Skeleton width="45%" />
          </div>
          <Skeleton width={42} />
        </div>
      </div>
      <div className="cart-total">
        <div className="cart-total-skeleton">
          <Skeleton kind="title" width={163} />
          <div className="cart-total-skeleton-price">
            <Skeleton width="58%" />
            <Skeleton width={60} height={20} />
          </div>
          <Skeleton width="72%" />
          <Skeleton kind="button" height={50} />
          <Skeleton kind="button" />
          <Skeleton width={115} />
        </div>
      </div>
    </div>
  );
}

export function CheckoutSkeleton({
  locale,
  donationMode = false,
  display,
}: {
  locale: Locale;
  donationMode?: boolean;
  display?: CommerceLocale;
}) {
  const w = { ...words[locale], ...display?.commerce.words };
  const donation = donationText(locale, display);
  const en = locale === "en";
  return (
    <>
      <div className="checkout-heading">
        <span className="back-link">
          <SkeletonText>
            {en ? "Your selected books" : "សៀវភៅដែលអ្នកបានជ្រើសរើស"}
          </SkeletonText>
        </span>
        <h1>
          <SkeletonText>{donationMode ? donation("checkout") : w.checkout}</SkeletonText>
        </h1>
        <p>
          <SkeletonText>
            {donationMode ? donation("checkoutIntro") : en
              ? "Your details, delivery and a clear order summary."
              : "ព័ត៌មានរបស់អ្នក ការដឹកជញ្ជូន និងសេចក្ដីសង្ខេបការបញ្ជាទិញ។"}
          </SkeletonText>
        </p>
      </div>
      <p className="checkout-sponsorship-unavailable">
        <SkeletonText>
          {en
            ? "Sponsorship is available for Khmer-language books only."
            : "ការឧបត្ថម្ភមានសម្រាប់សៀវភៅជាភាសាខ្មែរប៉ុណ្ណោះ។"}
        </SkeletonText>
      </p>
      <div className="checkout-grid">
        <div className="checkout-form-placeholder" lang={locale}>
          <fieldset>
            <legend>
              <SkeletonText>
                {en ? "Contact details" : "ព័ត៌មានទំនាក់ទំនង"}
              </SkeletonText>
            </legend>
            <div className="contact-fields">
              {(["name", "phone", "email", "organization"] as const).map(
                (key) => (
                  <label key={key}>
                    <SkeletonText>{w[key]}</SkeletonText>
                    <Input readOnly />
                  </label>
                ),
              )}
            </div>
            <div className="ui-skeleton-required">
              <RequiredKey lang={locale} />
            </div>
          </fieldset>
          <fieldset>
            <legend>
              <SkeletonText>{w.shipping}</SkeletonText>
            </legend>
            <div className="delivery-options">
              {[w.pickup, w.delivery].map((label) => (
                <label className="radio" key={label}>
                  <span className="ui-skeleton" data-kind="checkbox" />
                  <SkeletonText>{label}</SkeletonText>
                </label>
              ))}
            </div>
            <p className="muted">
              <SkeletonText>{w.pickupHelp}</SkeletonText>
            </p>
            <section className="pickup-info">
              <div className="pickup-layout">
                <div className="pickup-contact">
                  <h3>
                    <SkeletonText>
                      {en ? "Pick up at our office" : "មកយកនៅការិយាល័យរបស់យើង"}
                    </SkeletonText>
                  </h3>
                  <p>
                    <SkeletonText>{brand.site.copy.locationSummary}</SkeletonText>
                  </p>
                  <p>
                    <SkeletonText>{brand.site.copy.examplePhone}</SkeletonText>
                  </p>
                </div>
                <div className="pickup-map ui-skeleton" />
              </div>
            </section>
            <label>
              <SkeletonText>
                {en
                  ? "Notes / delivery instructions"
                  : "កំណត់ចំណាំ / ការណែនាំដឹកជញ្ជូន"}
              </SkeletonText>
              <Textarea readOnly />
            </label>
          </fieldset>
          <fieldset>
            <legend>
              <SkeletonText>{donationMode ? donation("method") : en ? "Payment" : "ការទូទាត់"}</SkeletonText>
            </legend>
            {[w.payway, donationMode ? donation("donateInPerson") : w.person].map((label) => (
              <label className="radio" key={label}>
                <span className="ui-skeleton" data-kind="checkbox" />
                <span className="payment-option-copy">
                  <strong>
                    <SkeletonText>{label}</SkeletonText>
                  </strong>
                  <small>
                    <SkeletonText>
                      {donationMode ? donation("bankHelp") : en
                        ? "Pay for the books you selected."
                        : "បង់ប្រាក់សម្រាប់សៀវភៅរបស់អ្នក។"}
                    </SkeletonText>
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
          <Button type="button" className="button checkout-submit">
            <SkeletonText>{donationMode ? donation("donateNow") : w.payNow}</SkeletonText>
          </Button>
        </div>
        <aside className="order-summary">
          <h2>
            <SkeletonText>
              {donationMode ? donation("summary") : en ? "Order summary" : "សេចក្ដីសង្ខេបការបញ្ជាទិញ"}
            </SkeletonText>
          </h2>
          <div className="order-summary-toggle">
            <span>
              <SkeletonText>
                {en ? "1 book · $10.00" : "១ ក្បាល · $10.00"}
              </SkeletonText>
            </span>
            <span>
              <SkeletonText>{en ? "View details" : "មើលព័ត៌មាន"}</SkeletonText>
            </span>
          </div>
          <div className="order-summary-content">
            <div className="cart-row">
              <Skeleton kind="cover" />
              <div className="ui-skeleton-stack">
                <strong>
                  <SkeletonText>
                    {en ? "A book from the shop" : "សៀវភៅមួយក្បាលពីហាង"}
                  </SkeletonText>
                </strong>
                <Skeleton kind="button" width={124} />
              </div>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

export function ProtectedOrderSkeleton({ locale }: { locale: Locale }) {
  const w = words[locale];
  return (
    <div className="order-status-skeleton">
      <div className="receipt-heading">
        <Skeleton kind="title" width={160} />
        <Skeleton width={110} height={17} />
      </div>
      <div className="ui-skeleton-panel order-status-skeleton-card ui-skeleton-form">
        <Skeleton kind="title" width="min(85%, 245px)" />
        <Skeleton width="70%" />
        <Skeleton width="48%" />
        <Skeleton width="60%" />
      </div>
      <div className="order-receipt-actions">
        <Skeleton kind="button" width={129} />
        <Skeleton kind="button" width={118} />
      </div>
      <div className="receipt-lines">
        <div>
          <Skeleton width="45%" />
          <Skeleton width={52} />
        </div>
      </div>
      <dl className="totals">
        {[locale === "en" ? "Books" : "សៀវភៅ", w.shipping, w.total].map(
          (label) => (
            <div
              key={label}
              className={label === w.total ? "grand-total" : undefined}
            >
              <dt>
                <SkeletonText>{label}</SkeletonText>
              </dt>
              <dd>
                <SkeletonText>$10.00</SkeletonText>
              </dd>
            </div>
          ),
        )}
      </dl>
    </div>
  );
}
