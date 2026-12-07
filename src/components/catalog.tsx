"use client";
import brand from "@/domain/brand.json";
import { useEffect, useMemo, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  StorefrontLink as Link,
  startStorefrontNavigation,
} from "@/components/navigation-progress";
import { ArrowRight, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/select-field";
import {
  categoryFromPath,
  categoryKey,
  categoryLabel,
  catalogPath,
  collectionsFor,
  primaryCollections,
  discoverProducts,
  type CatalogDiscovery,
} from "@/domain/discovery";
import type { Locale, Product } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { isOrderable } from "@/domain/catalog";
import { words } from "./i18n";
import { donationText } from "@/domain/donation";
import { useSelection } from "./selection";
import { SelectionToggle } from "./selection-toggle";
import { NewBookBadge } from "./new-book-badge";

const catalogActionClass =
  "catalog-buy border-primary bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground hover:bg-[var(--catalog-action-hover)] disabled:border-input disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100";

export function Catalog({
  products,
  locale,
  context = "catalog",
  discovery,
  khmerSearchEnabled = false,
  khmerSearchWords,
}: {
  products: Product[];
  locale: Locale;
  context?: "home" | "catalog";
  discovery: CatalogDiscovery;
  khmerSearchEnabled?: boolean;
  khmerSearchWords?: string[];
}) {
  const w = words[locale],
    km = locale === "km";
  const { donationMode } = useSelection(locale);
  const donation = donationText(locale);
  const params = useSearchParams(),
    pathname = usePathname();
  const query = params.get("q") || "";
  const category = categoryFromPath(pathname) || params.get("category") || "";
  const sort = ["price", "newest", "popular", "hot"].includes(
    params.get("sort") || "",
  )
    ? params.get("sort")!
    : "title";
  const parsedLimit = Number(params.get("limit"));
  const limit =
    Number.isSafeInteger(parsedLimit) && parsedLimit > 24
      ? Math.min(parsedLimit, 1000)
      : 24;
  const explicitAll = params.get("view") === "all";
  const home = context === "home" && !category && !query && !explicitAll;
  const collections = useMemo(
    () => collectionsFor(products, locale),
    [products, locale],
  );
  const visible = useMemo(
    () =>
      discoverProducts(products, locale, {
        query,
        category,
        sort,
        home,
        ...discovery,
        khmerSearchEnabled,
        khmerSearchWords,
      }),
    [
      products,
      locale,
      query,
      category,
      sort,
      home,
      discovery,
      khmerSearchEnabled,
      khmerSearchWords,
    ],
  );
  const newBooks = useMemo(
    () => new Set(discovery.newBookIds),
    [discovery.newBookIds],
  );
  const shown = visible.slice(0, limit);
  const sentinel = useRef<HTMLDivElement>(null);
  const scope = category || query || explicitAll || context === "catalog";
  const Heading = scope ? "h1" : "h2";
  const heading = category
    ? categoryLabel(category, locale)
    : query
      ? km
        ? `លទ្ធផលសម្រាប់ «${query}»`
        : `Results for “${query}”`
      : w.all;

  function update(options: {
    category?: string;
    query?: string;
    sort?: string;
    all?: boolean;
  }) {
    window.history.pushState(
      null,
      "",
      catalogPath(locale, {
        query,
        category,
        sort,
        all: explicitAll,
        ...options,
      }),
    );
  }
  function more() {
    const next = Math.min(limit + 24, visible.length);
    if (next <= limit) return;
    const url = new URL(window.location.href);
    url.searchParams.set("limit", String(next));
    window.history.replaceState(null, "", url);
  }
  useEffect(() => {
    const target = sentinel.current;
    if (
      !target ||
      limit >= visible.length ||
      !("IntersectionObserver" in window)
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        const url = new URL(window.location.href);
        const current = Math.max(
          24,
          Number(url.searchParams.get("limit")) || 24,
        );
        const next = Math.min(current + 24, visible.length);
        if (next <= current) return;
        url.searchParams.set("limit", String(next));
        window.history.replaceState(null, "", url);
      },
      { rootMargin: "320px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [limit, visible.length, query, category, sort]);

  return (
    <>
      <nav
        id="collections"
        className="collection-strip"
        aria-label={km ? "មើលតាមប្រភេទ" : "Browse collections"}
      >
        <div>
          <strong>{km ? "មើល៖" : "Browse:"}</strong>
          <button
            type="button"
            className={!category ? "is-current" : ""}
            aria-current={!category ? "page" : undefined}
            onClick={() => update({ category: "", query: "", all: true })}
          >
            {w.all}
          </button>
          {primaryCollections(collections).map((collection) => (
            <button
              key={collection.key}
              type="button"
              className={
                categoryKey(category) === collection.key ? "is-current" : ""
              }
              aria-current={
                categoryKey(category) === collection.key ? "page" : undefined
              }
              onClick={() =>
                update({ category: collection.key, query: "", all: false })
              }
            >
              {collection.label}
            </button>
          ))}
        </div>
      </nav>
      <section
        id="books"
        className={`catalog ${scope ? "catalog-results" : ""}`}
        aria-label={km ? "បញ្ជីសៀវភៅ" : "Book catalog"}
      >
        {scope ? (
          <nav
            className="catalog-breadcrumb"
            aria-label={km ? "ទីតាំងបច្ចុប្បន្ន" : "Breadcrumb"}
          >
            <Link href={`/${locale}`}>{km ? "ទំព័រដើម" : "Home"}</Link>
            <span aria-hidden="true">/</span>
            <button
              type="button"
              onClick={() => update({ category: "", query: "", all: true })}
            >
              {w.all}
            </button>
            {category ? (
              <>
                <span aria-hidden="true">/</span>
                <span aria-current="page">
                  {categoryLabel(category, locale)}
                </span>
              </>
            ) : null}
          </nav>
        ) : null}
        <div className="catalog-heading">
          <div>
            <Heading>{heading}</Heading>
            <p>
              {visible.length} {w.found}
            </p>
          </div>
          <div className="catalog-controls">
            <SelectField
              aria-label={km ? "ប្រភេទសៀវភៅ" : "Category"}
              value={categoryKey(category)}
              onValueChange={(value) =>
                update({ category: value, all: !value })
              }
            >
              <option value="">{w.all}</option>
              {category &&
              !collections.some((c) => c.key === categoryKey(category)) ? (
                <option value={categoryKey(category)} disabled>
                  {categoryLabel(category, locale)} (0)
                </option>
              ) : null}
              {collections.map((collection) => (
                <option key={collection.key} value={collection.key}>
                  {collection.label} ({collection.count})
                </option>
              ))}
            </SelectField>
            <SelectField
              aria-label={w.sort}
              value={sort}
              onValueChange={(value) => update({ sort: value })}
            >
              <option value="title">{w.title}</option>
              <option value="price">
                {km ? "តម្លៃ៖ ពីទាបទៅខ្ពស់" : "Price: low to high"}
              </option>
              <option value="newest">{w.newest}</option>
              <option value="popular">{km ? "ពេញនិយម" : "Popular"}</option>
              <option value="hot">{km ? "កំពុងពេញនិយម" : "Hot"}</option>
            </SelectField>
          </div>
        </div>
        {query || category ? (
          <div className="applied-filters">
            <span>
              {query ? (
                <>
                  <Search size={15} />
                  {query}
                </>
              ) : (
                categoryLabel(category, locale)
              )}
            </span>
            <Button
              variant="ghost"
              onClick={() => update({ query: "", category: "", all: true })}
            >
              <X size={16} />
              {km ? "លុបតម្រង" : "Clear filters"}
            </Button>
          </div>
        ) : null}
        <div className="books">
          {shown.map((product) => (
            <article
              key={product.id}
              className="book"
              data-product-id={product.id}
            >
              <div className="book-image-wrap">
                {newBooks.has(product.id) ? (
                  <NewBookBadge locale={locale} />
                ) : null}
                <SelectionToggle product={product} locale={locale} className="rounded-full" />
                <Link
                  href={`/${locale}/product/${product.slug[locale] || product.slug.en}`}
                  className="book-cover"
                >
                  {product.images[0] ? (
                    <img
                      src={product.images[0]}
                      alt={titleOf(product, locale)}
                      width="600"
                      height="600"
                      loading="lazy"
                    />
                  ) : (
                    <span>{titleOf(product, locale)}</span>
                  )}
                </Link>
              </div>
              <div className="book-meta">
                <h3>
                  <Link
                    href={`/${locale}/product/${product.slug[locale] || product.slug.en}`}
                  >
                    {titleOf(product, locale)}
                  </Link>
                </h3>
                <p className="book-price">
                  {product.ebookOnly || product.price === 0 ? (
                    <span>
                      {product.ebookOnly ? w.freeEbook : w.free}
                    </span>
                  ) : (
                    <>
                      <strong><bdi>{formatMoney(product.price)}</bdi></strong>
                      {donationMode ? <span>{donation("donation")}</span> : null}
                    </>
                  )}
                </p>
                {product.ebookOnly ? (
                  <Button asChild variant="outline" className={catalogActionClass}>
                    <Link
                      href={`/${locale}/product/${product.slug[locale] || product.slug.en}`}
                    >
                      {w.getEbook}
                      <ArrowRight size={16} aria-hidden />
                    </Link>
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className={catalogActionClass}
                    disabled={!isOrderable(product)}
                    onClick={() => {
                      try {
                        sessionStorage.setItem(
                          `${brand.site.namespace}-buy-now`,
                          JSON.stringify([
                            { productId: product.id, quantity: 1 },
                          ]),
                        );
                        const href = `/${locale}/checkout?buy=1`;
                        startStorefrontNavigation(href);
                        location.href = href;
                      } catch {
                        const href = `/${locale}/product/${product.slug[locale] || product.slug.en}`;
                        startStorefrontNavigation(href);
                        location.href = href;
                      }
                    }}
                  >
                    {isOrderable(product) ? (
                      <>
                        {donationMode ? donation("orderNow") : w.buy}
                        <ArrowRight size={16} aria-hidden />
                      </>
                    ) : (
                      w.unavailable
                    )}
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
        {!visible.length ? (
          <div className="catalog-empty">
            <Search size={30} />
            <h2>{km ? "រកមិនឃើញសៀវភៅទេ" : "No books found"}</h2>
            <p>
              {km
                ? "សាកល្បងពាក្យផ្សេង ឬមើលសៀវភៅទាំងអស់។"
                : "Try another title, author or ISBN, or browse all books."}
            </p>
            <Button
              onClick={() => update({ query: "", category: "", all: true })}
            >
              {w.all}
            </Button>
            <Button
              variant="outline"
              onClick={() => document.getElementById("shop-search")?.focus()}
            >
              {km ? "ស្វែងរកម្ដងទៀត" : "Search again"}
            </Button>
          </div>
        ) : null}
        {limit < visible.length ? (
          <div className="catalog-loading" ref={sentinel}>
            <p role="status">
              {km
                ? `បានបង្ហាញ ${shown.length} នៃ ${visible.length} សៀវភៅ`
                : `Showing ${shown.length} of ${visible.length} books`}
            </p>
            <Button variant="outline" onClick={more}>
              {km ? "មើលសៀវភៅបន្ថែម" : "Load more books"}
              <ArrowRight size={17} />
            </Button>
          </div>
        ) : visible.length ? (
          <p className="catalog-end">
            {km
              ? `បានបង្ហាញសៀវភៅទាំង ${visible.length}`
              : `You’ve seen all ${visible.length} books in this selection.`}
          </p>
        ) : null}
      </section>
    </>
  );
}
