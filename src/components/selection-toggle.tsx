"use client";
import { useState } from "react";
import { Heart, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Product, Locale } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { isOrderable } from "@/domain/catalog";
import { useSelection } from "./selection";
import { loadCart, saveCart } from "./selection-store";
import { cn } from "@/lib/utils";

export function SelectionToggle({
  product,
  locale,
  showLabel = false,
  localization,
  className,
}: {
  product: Product;
  locale: Locale;
  showLabel?: boolean;
  className?: string;
  localization?: {
    cart: { add: string; remove: string };
    favorites: { add: string; remove: string };
    title: string;
    storageError: string;
  };
}) {
  const { mode, items, copy: fallbackCopy } = useSelection(locale);
  const copy = localization?.[mode] || fallbackCopy;
  const saved = items.some((item) => item.productId === product.id);
  const [error, setError] = useState("");
  const label = mode === "favorites" && saved ? copy.remove : copy.add;
  if (product.ebookOnly) return null;
  return (
    <>
      <Button
        variant={showLabel ? "outline" : "ghost"}
        type="button"
        className={cn("selection-toggle", showLabel && "is-labelled", saved && "is-saved", className)}
        aria-label={`${label}: ${localization?.title || titleOf(product, locale)}`}
        aria-pressed={mode === "favorites" ? saved : undefined}
        disabled={!saved && !isOrderable(product)}
        onClick={() => {
          try {
            const list = loadCart();
            const old = list.find((item) => item.productId === product.id);
            if (mode === "favorites" && old) saveCart(list.filter((item) => item.productId !== product.id));
            else if (old)
              saveCart(
                list.map((item) =>
                  item.productId === product.id ? { ...item, quantity: item.quantity + 1 } : item,
                ),
              );
            else
              saveCart([
                ...list,
                {
                  productId: product.id,
                  quantity: 1,
                },
              ]);
            setError("");
          } catch {
            setError(
              localization?.storageError ||
                (locale === "en"
                  ? "Your books could not be saved. Enable browser storage and retry."
                  : "មិនអាចរក្សាទុកសៀវភៅបានទេ។ សូមព្យាយាមម្ដងទៀត។"),
            );
          }
        }}
      >
        {mode === "favorites" ? (
          <Heart size={21} fill={saved ? "currentColor" : "none"} />
        ) : (
          <ShoppingBag size={21} />
        )}
        {showLabel ? <span>{label}</span> : null}
      </Button>
      {error ? (
        <p className="selection-error" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}
