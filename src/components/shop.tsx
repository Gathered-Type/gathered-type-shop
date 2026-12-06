"use client";
import brand from "@/domain/brand.json";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { StorefrontLink as Link } from "@/components/navigation-progress";
import type { Locale } from "@/domain/types";
import { useHumanCheck } from "./turnstile";
import { words } from "./i18n";
import { api } from "@/lib/shop-api";

export { loadCart, saveCart, CART_KEY } from "./selection-store";
export { api };

export function Newsletter({ locale }: { locale: Locale }) {
  const w = words[locale];
  const human = useHumanCheck("newsletter", locale);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  return (
    <Form
      lang={locale}
      className="newsletter"
      instructions={false}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (sending) return;
        setSending(true);
        setMessage("");
        setFailed(false);
        try {
          const data = new FormData(form);
          const token = await human.token();
          await api(
            "newsletter",
            {
              email: data.get("email"),
              locale,
              consent: data.get("consent") === "on",
            },
            { headers: token ? { "X-Turnstile-Token": token } : undefined },
          );
          setMessage(
            locale === "en"
              ? "Check your email for a confirmation link. If you recently requested one, please use that link."
              : "សូមពិនិត្យអ៊ីមែលរបស់អ្នកសម្រាប់តំណបញ្ជាក់។ ប្រសិនបើអ្នកទើបស្នើសុំ សូមប្រើតំណដែលបានផ្ញើរួច។",
          );
          form.reset();
        } catch (e) {
          setFailed(true);
          setMessage((e as Error).message);
        } finally {
          setSending(false);
        }
      }}
    >
      <h2>{w.newsletter}</h2>
      <FormLabel>
        {locale === "en" ? "Email" : "អ៊ីមែល"}
        <Input
          name="email"
          type="email"
          required
          disabled={sending}
          autoComplete="email"
          spellCheck={false}
        />
      </FormLabel>
      <FormLabel className="check">
        <Input type="checkbox" required name="consent" disabled={sending} />
        {w.consent}
      </FormLabel>
      {human.widget}
      <Button variant="secondary" className="secondary" disabled={sending}>
        {sending ? (locale === "en" ? "Sending…" : "កំពុងផ្ញើ…") : w.subscribe}
      </Button>
      <StatusMessage tone={failed ? "error" : "info"}>{message}</StatusMessage>
    </Form>
  );
}
export function Footer({ locale }: { locale: Locale }) {
  const year = new Intl.DateTimeFormat("en", {
    year: "numeric",
    timeZone: brand.operations.timeZone,
  }).format(new Date());
  return (
    <footer className="site-footer">
      <div className="footer-top">
        <div className="footer-identity">
          <div className="footer-brands">
            <Link href={`/${locale}`}>
              <img
                className="footer-logo"
                src={brand.inverseLogo}
                width="175"
                height="98"
                alt={brand.site.seoName || brand.name[locale]}
                loading="lazy"
              />
            </Link>
            {brand.footer.ownerLogo && (
              <img
                className="footer-action-logo"
                src={brand.footer.ownerLogo}
                width="500"
                height="235"
                alt={brand.footer.owner[locale]}
                loading="lazy"
              />
            )}
          </div>
          {brand.footer.affiliation[locale] && (
            <p className="footer-ministry">{brand.footer.affiliation[locale]}</p>
          )}
          <p className="footer-description">
            {brand.site.copy.footer[locale]}
          </p>
        </div>
        <nav
          className="footer-links"
          aria-label={locale === "en" ? "Footer links" : "តំណនៅខាងក្រោមទំព័រ"}
        >
          <Link href={`/${locale}/pages/privacy-policy`}>
            {locale === "en" ? "Privacy policy" : "គោលការណ៍ឯកជនភាព"}
          </Link>
          <Link href={`/${locale}/orders`}>{words[locale].yourOrders}</Link>
          <Link href={`/${locale}/pages/refund_returns`}>
            {locale === "en" ? "Returns & refunds" : "ការសងត្រឡប់"}
          </Link>
          <Link href={`/${locale}/analytics-preferences`}>
            {locale === "en" ? "Analytics preferences" : "ជម្រើសវិភាគទិន្នន័យ"}
          </Link>
        </nav>
      </div>
      <div className="footer-bottom">
        <p className="footer-copyright">
          © {year} {brand.footer.owner[locale]}
        </p>
        {brand.site.footerPaymentImage && (
          <div className="footer-payments">
            <span>{locale === "en" ? "We accept" : "យើងទទួល៖"}</span>
          <img
            src={brand.site.footerPaymentImage}
            width="183"
            height="51"
            alt="ABA Pay / KHQR"
            loading="lazy"
          />
          </div>
        )}
      </div>
    </footer>
  );
}
