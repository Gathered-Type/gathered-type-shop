"use client";
import { Form } from "@/components/ui/form";
import { FormLabel } from "@/components/ui/form-label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { QuantityStepper } from "@/components/ui/quantity-stepper";
import { useId, useState } from "react";
import type { CartItem, Locale, Product } from "@/domain/types";
import { formatMoney, parseMoney } from "@/domain/money";
export function SponsorshipForm({
  product: p,
  locale,
  initial,
  onSave,
  label,
  autoFocus = false,
  onQuantityChange,
}: {
  product: Product;
  locale: Locale;
  initial?: CartItem;
  onSave: (item: CartItem) => void;
  label: string;
  autoFocus?: boolean;
  onQuantityChange?: (quantity: number) => void;
}) {
  const id = useId(),
    km = locale === "km";
  const [error, setError] = useState("");
  const [quantity, setQuantity] = useState(initial?.quantity || 1);
  return (
    <Form
      lang={locale}
      className="sponsorship-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          const unit = parseMoney(String(f.get("contribution")));
          const reason = String(f.get("reason") || "").trim(),
            sought = f.get("sought");
          if (unit > p.price || (unit === p.price && p.price !== 0))
            throw Error(
              p.price === 0
                ? km
                  ? "សៀវភៅនេះឥតគិតថ្លៃរួចហើយ។ សូមបញ្ចូល 0.00។"
                  : "This book is already free. Enter 0.00."
                : km
                  ? "សូមស្នើតម្លៃទាបជាងតម្លៃធម្មតា។"
                  : "Enter an amount below the regular price.",
            );
          if (reason.length < 10 || !["yes", "no"].includes(String(sought)))
            throw Error(
              km
                ? "សូមពន្យល់ពីតម្រូវការ ហើយឆ្លើយសំណួរខាងក្រោម។"
                : "Explain your need and answer the sponsorship question.",
            );
          onSave({
            productId: p.id,
            quantity,
            chosenPrice: unit,
            sponsorship: { reason, soughtElsewhere: sought === "yes" },
          });
          setError("");
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <p>
        {km
          ? "សំណើតម្លៃទាបត្រូវការការអនុម័ត។ យើងនឹងផ្ញើអ៊ីមែលអំពីតម្លៃដែលអាចផ្តល់បាន។ អ្នកអាចបញ្ជាក់ ឬបោះបង់ មុនពេលបង់ប្រាក់។"
          : "A lower price needs approval. We will email the price we can offer. You can confirm or cancel before paying."}
      </p>
      <div className="quantity-label">
        <span>{km ? "ចំនួន" : "Quantity"}</span>
        <QuantityStepper
          value={quantity}
          onChange={(n) => {
            setQuantity(n);
            onQuantityChange?.(n);
          }}
          locale={locale}
          label={km ? "ចំនួន" : "Quantity"}
        />
      </div>
      <FormLabel>
        {km
          ? "តម្លៃដែលអ្នកអាចបង់ក្នុងមួយក្បាល (USD)"
          : "Your contribution per copy (USD)"}
        <Input
          name="contribution"
          autoFocus={autoFocus}
          inputMode="decimal"
          required
          defaultValue={
            initial?.chosenPrice === undefined
              ? ""
              : (initial.chosenPrice / 100).toFixed(2)
          }
          placeholder={km ? "ឧទាហរណ៍៖ 0.00" : "e.g. 0.00"}
          aria-describedby={`${id}-amount`}
        />
      </FormLabel>
      <small id={`${id}-amount`}>
        {km ? "តម្លៃធម្មតា៖" : "Regular price:"} {formatMoney(p.price)}.{" "}
        {km
          ? "អ្នកអាចស្នើឥតគិតថ្លៃ ប្រសិនបើត្រូវការ។"
          : "You may request a free copy if needed."}
      </small>
      <FormLabel>
        {km
          ? "ហេតុអ្វីបានជាអ្នកស្នើការឧបត្ថម្ភ?"
          : "Why are you requesting sponsorship?"}
        <Textarea
          name="reason"
          rows={4}
          minLength={10}
          maxLength={3000}
          required
          defaultValue={initial?.sponsorship?.reason || ""}
          hint={
            km
              ? "សូមពន្យល់ថាអ្នកនឹងប្រើសៀវភៅទាំងនេះយ៉ាងដូចម្តេច និងហេតុអ្វីអ្នកត្រូវការជំនួយ។ យ៉ាងតិច 10 តួអក្សរ។"
              : "Tell us how you will use these books and why you need help with the cost. Use at least 10 characters."
          }
        />
      </FormLabel>
      <fieldset>
        <legend>
          {km
            ? "តើអ្នកបានស្វែងរកការឧបត្ថម្ភពីកន្លែងផ្សេងទៀតឬទេ?"
            : "Have you sought sponsorship through other means?"}
        </legend>
        <FormLabel className="radio">
          <Input
            name="sought"
            type="radio"
            value="yes"
            required
            defaultChecked={initial?.sponsorship?.soughtElsewhere === true}
          />
          {km ? "បាទ/ចាស" : "Yes"}
        </FormLabel>
        <FormLabel className="radio">
          <Input
            name="sought"
            type="radio"
            value="no"
            required
            defaultChecked={initial?.sponsorship?.soughtElsewhere === false}
          />
          {km ? "ទេ" : "No"}
        </FormLabel>
      </fieldset>
      <p role="alert" className="error">
        {error}
      </p>
      <Button variant="default" className="button" type="submit">
        {label}
      </Button>
    </Form>
  );
}
