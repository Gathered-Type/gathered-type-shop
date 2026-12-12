"use client";
import {
  NewsletterPreferencesHeading,
  NewsletterPreferencesSkeleton,
} from "./newsletter-preferences-loading";
import { LoadingRegion, LoadingWait } from "./ui/loading";
import { StatusMessage } from "./ui/status-message";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { useEffect, useRef, useState } from "react";
import type { Locale } from "@/domain/types";
import type { MarketingPreferences } from "@/domain/marketing";
import { api } from "./shop";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
export function NewsletterPreferences({ locale }: { locale: Locale }) {
  const km = locale === "km";
  const requestId = useRef(0),
    loadingRequest = useRef(false),
    mutation = useRef(false);
  const [token, setToken] = useState(""),
    [file, setFile] = useState(""),
    [data, setData] = useState<MarketingPreferences | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState<{
      text: string;
      tone: "info" | "success";
    } | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [loading, setLoading] = useState(true);
  function failure(error: unknown) {
    const status = (error as { status?: number })?.status;
    if (status === 404)
      return km
        ? "តំណអ៊ីមែលនេះមិនត្រឹមត្រូវ ឬផុតកំណត់ហើយ។ សូមស្នើសុំតំណថ្មី។"
        : "This email link is invalid or has expired. Please request a new link.";
    if (status === 409)
      return km
        ? "ជម្រើសត្រូវបានផ្លាស់ប្តូរ។ សូមផ្ទុកជម្រើសឡើងវិញ មុននឹងរក្សាទុក។"
        : "Preferences changed. Reload before saving.";
    if (status === 400)
      return km
        ? "សូមពិនិត្យជម្រើសរបស់អ្នក ហើយជ្រើសរើសយ៉ាងហោចណាស់មួយភាសា។"
        : "Review your choices and select at least one newsletter language.";
    if (status === 429)
      return km
        ? "សំណើច្រើនពេក។ សូមរង់ចាំបន្តិច ហើយសាកល្បងម្តងទៀត។"
        : "Too many requests. Please wait a little before trying again.";
    if (status === 503)
      return km
        ? "ជម្រើសអ៊ីមែលមិនទាន់អាចប្រើបានទេ។ សូមសាកល្បងម្តងទៀតនៅពេលក្រោយ។"
        : "Email preferences are temporarily unavailable. Please try again later.";
    return km
      ? "មិនអាចបំពេញសំណើនេះបានទេ។ សូមសាកល្បងម្តងទៀត។"
      : "We couldn't complete this request. Please try again.";
  }
  async function load(
    value: string,
    signal?: AbortSignal,
    afterConfirmation = false,
  ) {
    if (mutation.current && !afterConfirmation) return;
    const id = ++requestId.current;
    loadingRequest.current = true;
    setLoading(true);
    setError("");
    setStatus(null);
    try {
      const r = await fetch("/shop-api/newsletter/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: value }),
        signal,
        cache: "no-store",
      });
      const d = await r.json();
      if (!r.ok) throw Object.assign(Error(d.error), { status: r.status });
      if (!signal?.aborted && id === requestId.current) {
        setData(d);
        setSelected(d.languages.length ? d.languages : [locale]);
      }
    } catch (e) {
      if (!signal?.aborted && id === requestId.current) setError(failure(e));
    } finally {
      if (id === requestId.current) {
        loadingRequest.current = false;
        if (!signal?.aborted) setLoading(false);
      }
    }
  }
  useEffect(() => {
    const value = location.hash.slice(1),
      abort = new AbortController();
    setToken(value);
    if (value.startsWith("download.")) {
      const open = async () => {
        if (document.visibilityState !== "visible" || mutation.current) return;
        mutation.current = true;
        try {
          const { url } = await api("downloads/open", { token: value });
          history.replaceState(null, "", location.pathname);
          setFile(url);
          location.replace(url);
        } catch (e) {
          setLoading(false);
          setError(failure(e));
        }
      };
      document.addEventListener("visibilitychange", open, {
        signal: abort.signal,
      });
      void open();
    } else if (value.startsWith("manage.")) void load(value, abort.signal);
    else {
      setLoading(false);
      if (value && !value.startsWith("confirm."))
        setError(km ? "តំណនេះមិនត្រឹមត្រូវទេ។" : "This email link is invalid.");
    }
    return () => {
      requestId.current++;
      abort.abort();
    };
  }, []);
  async function confirm() {
    if (mutation.current || loadingRequest.current) return;
    mutation.current = true;
    requestId.current++;
    setBusy(true);
    setError("");
    try {
      const d = await api("newsletter/confirm", { token });
      setToken(d.manageToken);
      history.replaceState(null, "", location.pathname + "#" + d.manageToken);
      await load(d.manageToken, undefined, true);
      setStatus({
        tone: "success",
        text: km ? "បានបញ្ជាក់អ៊ីមែលរបស់អ្នក។" : "Your email is confirmed.",
      });
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
      mutation.current = false;
    }
  }
  async function save(subscribed: boolean) {
    if (!data || mutation.current || loadingRequest.current) return;
    mutation.current = true;
    requestId.current++;
    setBusy(true);
    setError("");
    setStatus(null);
    try {
      const d = await api("newsletter/save", {
        token,
        version: data.version,
        subscribed,
        languages: selected,
      });
      setData(d);
      setStatus({
        tone: d.confirmationRequired ? "info" : "success",
        text: d.confirmationRequired
          ? km
            ? "សូមពិនិត្យអ៊ីមែលដើម្បីបញ្ជាក់ការជាវឡើងវិញ។"
            : "Check your email to confirm your subscription request."
          : subscribed
            ? km
              ? "បានរក្សាទុកជម្រើស។"
              : "Your email preferences are saved."
            : km
              ? "អ្នកបានឈប់ទទួលព័ត៌មានសៀវភៅពីហាង។"
              : "You have unsubscribed from shop book news.",
      });
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
      mutation.current = false;
    }
  }
  if (token.startsWith("download."))
    return (
      <section className="prose newsletter-preferences">
        <h1>{km ? "តំណទាញយករបស់អ្នក" : "Your download"}</h1>
        {error ? (
          <StatusMessage tone="error">{error}</StatusMessage>
        ) : file ? (
          <a href={file}>{km ? "បើកឯកសារ" : "Open your file"}</a>
        ) : (
          <LoadingWait label={km ? "កំពុងបើកឯកសារ…" : "Opening your file…"} />
        )}
      </section>
    );
  return (
    <section className="prose newsletter-preferences">
      <NewsletterPreferencesHeading locale={locale} />
      {loading ? (
        <LoadingRegion
          label={km ? "កំពុងផ្ទុក…" : "Loading your preferences…"}
          indicator={<NewsletterPreferencesSkeleton locale={locale} />}
        />
      ) : null}
      {!loading && token.startsWith("confirm.") && !data ? (
        <>
          <p>
            {km
              ? "ចុចប៊ូតុងខាងក្រោម ដើម្បីបញ្ជាក់ថាអ្នកចង់ទទួលព័ត៌មានសៀវភៅ។"
              : "Confirm that you want to receive book news using the button below."}
          </p>
          <Button onClick={confirm} disabled={busy}>
            {busy
              ? km
                ? "កំពុងបញ្ជាក់…"
                : "Confirming…"
              : km
                ? "បញ្ជាក់ការជាវ"
                : "Confirm subscription"}
          </Button>
        </>
      ) : null}
      {!loading && !token ? (
        <p>
          {km
            ? "សូមប្រើតំណក្នុងអ៊ីមែលរបស់អ្នក ឬចុះឈ្មោះតាមទម្រង់ព័ត៌មានសៀវភៅនៅទំព័រដើម។"
            : "Use the private link in your email, or request a subscription through the book-news form on the home page."}
        </p>
      ) : null}
      {data ? (
        <>
          <p>
            <strong>{data.email}</strong>
          </p>
          <p>
            {data.status === "subscribed"
              ? km
                ? "អ្នកកំពុងជាវព័ត៌មានសៀវភៅ។"
                : "You are subscribed to shop book news."
              : data.status === "unsubscribed"
                ? km
                  ? "អ្នកបានឈប់ជាវព័ត៌មានសៀវភៅ។"
                  : "You are unsubscribed from shop book news."
                : km
                  ? "សំណើរបស់អ្នកកំពុងរង់ចាំការបញ្ជាក់។"
                  : "Your subscription is awaiting confirmation."}
          </p>
          {data.suppression !== "none" ? (
            <p role="status">
              {km
                ? "ការផ្ញើព័ត៌មានសៀវភៅត្រូវបានផ្អាកសម្រាប់អាសយដ្ឋាននេះ។ ទាក់ទងហាង ប្រសិនបើអ្នកត្រូវការជំនួយ។"
                : "Book-news delivery is paused for this address. Contact the shop if you need help restoring delivery."}
            </p>
          ) : null}
          <Form
            lang={locale}
            onSubmit={(e) => {
              e.preventDefault();
              void save(true);
            }}
          >
            <fieldset disabled={busy || loading}>
              <legend>{km ? "ភាសាព័ត៌មានសៀវភៅ" : "Book-news languages"}</legend>
              {(["km", "en"] as const).map((language) => (
                <FormLabel className="check" key={language}>
                  <Input
                    type="checkbox"
                    checked={selected.includes(language)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, language]
                          : selected.filter((v) => v !== language),
                      )
                    }
                  />
                  {language === "km" ? "ខ្មែរ · Khmer" : "English · អង់គ្លេស"}
                </FormLabel>
              ))}
              <div className="marketing-actions">
                <Button type="submit" disabled={!selected.length}>
                  {busy
                    ? km
                      ? "កំពុងរក្សាទុក…"
                      : "Saving…"
                    : data.status === "subscribed"
                      ? km
                        ? "រក្សាទុកជម្រើស"
                        : "Save preferences"
                      : km
                        ? "ស្នើសុំជាវ"
                        : "Request subscription"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void save(false)}
                >
                  {km ? "ឈប់ទទួលព័ត៌មានសៀវភៅ" : "Unsubscribe from shop news"}
                </Button>
              </div>
            </fieldset>
          </Form>
        </>
      ) : null}
      <StatusMessage tone={status?.tone}>{status?.text}</StatusMessage>
      {error ? (
        <div role="alert">
          <p className="error">{error}</p>
          {token.startsWith("manage.") ? (
            <Button
              variant="outline"
              disabled={busy || loading}
              onClick={() => void load(token)}
            >
              {km ? "ផ្ទុកជម្រើសឡើងវិញ" : "Reload preferences"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
