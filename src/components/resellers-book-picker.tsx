"use client";

import { useEffect, useId, useRef, useState } from "react";
import { normalizeResellerCode } from "@/domain/resellers";
import { SEARCH_QUERY_MAX_LENGTH } from "@/domain/search";
import { khmerSearch } from "@/modules/khmer-search";
import { type Product } from "@/domain/types";
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxStatus,
} from "./ui/combobox";
import { FormLabel } from "./ui/form-label";

type PickableBook = Pick<Product, "id" | "sku" | "title" | "barcodes"> &
  Partial<Pick<Product, "author">>;

export function ResellerBookPicker<T extends PickableBook>({
  products,
  onAdd,
  available,
  disabled,
  focusOnMount,
  khmerSearchEnabled,
  khmerSearchWords,
}: {
  products: T[];
  onAdd: (product: T) => void;
  available?: (product: T) => number;
  disabled?: boolean;
  focusOnMount?: boolean;
  khmerSearchEnabled?: boolean;
  khmerSearchWords?: string[];
}) {
  const searchId = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusOnMount) input.current?.focus();
  }, [focusOnMount]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const phrase = query.trim().slice(0, SEARCH_QUERY_MAX_LENGTH);
  const searchable = (product: T) =>
    [
      product.title.en,
      product.title.km,
      product.author,
      product.sku,
      ...product.barcodes,
    ]
      .filter(Boolean)
      .join(" ");
  const matches = !phrase
    ? []
    : khmerSearchEnabled
      ? khmerSearch(products, phrase, searchable, khmerSearchWords)
      : products.filter((product) =>
          searchable(product)
            .normalize("NFKC")
            .toLowerCase()
            .includes(phrase.normalize("NFKC").toLowerCase()),
        );
  const title = (product: T) =>
    product.title.en || product.title.km || product.sku;
  function select(product: T) {
    onAdd(product);
    if (available && available(product) < 1) return;
    setQuery("");
    setOpen(false);
    input.current?.focus();
  }

  return (
    <div>
      <FormLabel htmlFor={searchId}>Find or scan a book</FormLabel>
      <Combobox<T>
        items={matches.slice(0, 12)}
        inputValue={query}
        open={open && !!query.trim()}
        disabled={disabled}
        itemToStringLabel={title}
        isItemEqualToValue={(a, b) => a.id === b.id}
        onOpenChange={setOpen}
        onInputValueChange={(value) => {
          setQuery(value);
          setOpen(true);
        }}
        onValueChange={(product) => product && select(product)}
      >
        <ComboboxInput
          id={searchId}
          inputRef={input}
          suggestionsLabel="Show matching books"
          aria-describedby={`${searchId}-help`}
          placeholder="Title, SKU or barcode"
          autoComplete="off"
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            if (event.nativeEvent.isComposing) {
              event.preventDefault();

              return;
            }
            const code = normalizeResellerCode(query);
            const exact = code
              ? products.filter((product) =>
                  [product.sku, ...product.barcodes].some(
                    (value) => normalizeResellerCode(value) === code,
                  ),
                )
              : [];
            const choice =
              exact.length === 1
                ? exact[0]
                : matches.length === 1
                  ? matches[0]
                  : null;
            if (choice) {
              event.preventDefault();

              select(choice);
            } else if (!open || !matches.length) event.preventDefault();
          }}
        />
        <ComboboxContent className="resellers-book-picker">
          {!matches.length ? (
            <ComboboxStatus className="resellers-picker-status">
              No matching books. Check the title, SKU or barcode.
            </ComboboxStatus>
          ) : null}
          <ComboboxList>
            {(product: T) => (
              <ComboboxItem
                key={product.id}
                value={product}
                disabled={available ? available(product) < 1 : undefined}
              >
                <span className="resellers-book-choice">
                  <strong>{title(product)}</strong>
                  {product.title.en && product.title.km ? (
                    <span lang="km">{product.title.km}</span>
                  ) : null}
                  <small>
                    {product.sku}
                    {available ? ` · ${available(product)} available` : ""}
                  </small>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
          {matches.length > 12 ? (
            <ComboboxStatus className="resellers-picker-status">
              Showing 12 of {matches.length} matches. Refine your search.
            </ComboboxStatus>
          ) : null}
        </ComboboxContent>
      </Combobox>
      <p id={`${searchId}-help`} className="muted">
        Select a result or scan a barcode and press Enter.
      </p>
    </div>
  );
}
