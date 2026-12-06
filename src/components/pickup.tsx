import brand from "@/domain/brand.json";
import { commerceText, type CommerceLocale } from "@/domain/storefront-localization";
import type { Locale } from "@/domain/types";
import {
  pickupDirections,
  pickupAddress,
  pickupPhoneHref,
  type PickupContact,
} from "@/domain/pickup";
export function PickupInfo({
  locale,
  contact,
  display,
}: {
  locale: Locale;
  contact: PickupContact;
  display?: CommerceLocale;
}) {
  const text = commerceText(locale, display);
  const phone = pickupPhoneHref(contact.phone);
  const hours = contact.hours[locale];
  const directions = pickupDirections(contact.address);
  return (
    <section
      className="pickup-info"
      aria-label={text("Pickup location and contact", "ទីតាំង និងព័ត៌មានទំនាក់ទំនងសម្រាប់មកយក")}
    >
      <div className="pickup-layout">
        <div className="pickup-contact">
          <h3>{text("Pick up at our office", "មកយកនៅការិយាល័យរបស់យើង")}</h3>
          <p lang={display ? locale : undefined}>{pickupAddress(contact, locale)}</p>
          <dl>
            {hours ? (
              <div>
                <dt>{text("Office hours", "ម៉ោងធ្វើការ")}</dt>
                <dd lang={display ? locale : undefined}>{hours}</dd>
              </div>
            ) : null}
            {contact.phone ? (
              <div>
                <dt>{text("Shop phone", "លេខទូរស័ព្ទហាង")}</dt>
                <dd>{phone ? <a href={phone}>{contact.phone}</a> : contact.phone}</dd>
              </div>
            ) : null}
          </dl>
          {directions && (
            <a className="pickup-directions" href={directions} target="_blank" rel="noopener noreferrer">
              {text("Get directions to the office", "មើលផ្លូវទៅការិយាល័យ")}
            </a>
          )}
        </div>
        {brand.site.pickup.embed && (
        <iframe
          className="pickup-map"
          title={
            display
              ? text("Map to the shop office", "Map to the shop office")
              : locale === "en"
                ? `Map to the ${brand.name.en} office`
                : `ផែនទីទៅការិយាល័យ${brand.name.km}`
          }
          src={brand.site.pickup.embed}
          loading="lazy"
          referrerPolicy="no-referrer"
          allowFullScreen
        />
        )}
      </div>
    </section>
  );
}
