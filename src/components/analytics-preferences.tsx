"use client";
import { useEffect, useState } from "react";
import {
  analyticsAllowed,
  setAnalyticsPreference,
} from "@/lib/analytics-client";
import { Input } from "./ui/input";
import type { Locale } from "@/domain/types";
export function AnalyticsPreferences({ locale }: { locale: Locale }) {
  const [allowed, setAllowed] = useState(false),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setAllowed(analyticsAllowed());
    setReady(true);
  }, []);
  const km = locale === "km";
  return (
    <section className="content-page">
      <h1>{km ? "ជម្រើសវិភាគទិន្នន័យ" : "Analytics preferences"}</h1>
      <p>
        {km
          ? "យើងប្រើទិន្នន័យសង្ខេបអំពីការចូលមើលហាង ការមើលសៀវភៅ ការជ្រើសរើស និងការចុចទាញយក ដើម្បីកែលម្អហាង។ ព្រឹត្តិការណ៍វិភាគមិនកត់ត្រាឈ្មោះ អ៊ីមែល អាសយដ្ឋាន IP ពាក្យស្វែងរក តំណពេញ ឬតំណបញ្ជាទិញឯកជនទេ។ វគ្គចូលមើលបញ្ចប់ក្រោយអសកម្ម ៣០ នាទី។ កំណត់ត្រាវិភាគផ្ទាល់របស់ហាងត្រូវបានរក្សាទុកជាអចិន្ត្រៃយ៍ ដោយមិនផុតកំណត់ដោយស្វ័យប្រវត្តិ ហើយមិនមានលេខសម្គាល់សម្រាប់ការផ្សាយពាណិជ្ជកម្មឆ្លងគេហទំព័រទេ។"
          : "Our built-in analytics uses first-party counts of visits, book views, saved books and download clicks to improve the shop. These visit events do not record names, emails, IP addresses, full URLs, search terms or private order links. Browser sessions end after 30 minutes of inactivity. These records are retained indefinitely with no automatic expiry; there is no cross-site advertising identifier."}
      </p>
      <p>
        {km
          ? "ទំព័រហាងសាធារណៈក៏ប្រើ Google Analytics ដើម្បីយល់អំពីការចូលមើលផងដែរ។ Google អាចប្រើខូគីវិភាគ និងដំណើរការព័ត៌មានអំពីទំព័រដែលបានចូលមើល។ មុខងារផ្សាយពាណិជ្ជកម្មត្រូវបានបិទ។ ជម្រើសខាងក្រោម និងសញ្ញាឯកជនភាពរបស់កម្មវិធីរុករកក៏គ្រប់គ្រង Google Analytics ផងដែរ។"
          : "Public shop pages also use Google Analytics to understand visits. Google may use analytics cookies and process information about the pages you visit. Advertising features are disabled. The preference below and your browser privacy signals also control Google Analytics."}
      </p>
      <p>
        {km
          ? "ជម្រើសនេះមិនប៉ះពាល់ដល់ការទិញ បង្កាន់ដៃ ឬកំណត់ត្រាហិរញ្ញវត្ថុដែលហាងត្រូវការសម្រាប់ដំណើរការបញ្ជាទិញទេ។ យើងគោរព Do Not Track និង Global Privacy Control របស់កម្មវិធីរុករក។ វគ្គចូលមើលអាចភ្ជាប់ទៅការទិញរបស់វា ដើម្បីរាប់អត្រាបម្លែងជាសង្ខេប ប៉ុន្តែមិនប្រើសម្រាប់ការផ្សាយពាណិជ្ជកម្មទេ។"
          : "This preference does not affect checkout, receipts or the financial records the shop needs to process orders. Browser Do Not Track and Global Privacy Control are respected. A visit may be associated with its checkout for aggregate conversion counts; it is not used for advertising."}
      </p>
      <label className="check">
        <Input
          type="checkbox"
          checked={allowed}
          disabled={!ready}
          onChange={(e) => {
            try {
              setAnalyticsPreference(e.target.checked);
              setAllowed(analyticsAllowed());
              setError("");
            } catch {
              setAllowed(false);
              setError(
                km
                  ? "មិនអាចរក្សាទុកជម្រើសបានទេ។"
                  : "Tracking is stopped for this page. Your browser could not fully save the preference for future visits.",
              );
            }
          }}
        />
        {km ? "អនុញ្ញាតការវិភាគហាង" : "Allow shop analytics"}
      </label>
      <p role="status">
        {ready
          ? allowed
            ? km
              ? "បានបើក"
              : "Analytics allowed in this browser."
            : km
              ? "បានបិទ"
              : "Analytics is disabled in this browser, including when a browser privacy signal is enabled."
          : ""}
      </p>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
