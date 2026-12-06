"use client";
import brand from "@/domain/brand.json";
import { Form } from "@/components/ui/form";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import { StorefrontLink as Link, startStorefrontNavigation } from "@/components/navigation-progress";
import { Search, ShoppingBag, Heart, ChevronDown, ArrowRight } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  categoryFromPath,
  categoryKey,
  catalogPath,
  primaryCollections,
  type Collection,
} from "@/domain/discovery";
import type { LanguageOption } from "@/domain/storefront-localization";
import type { Locale } from "@/domain/types";
import { selectionPath } from "@/domain/storefront";
import { useSelection } from "./selection";
import { words } from "./i18n";

export function Header({
  locale,
  beta = true,
  alternate,
  alternateRoot,
  alternateFlag,
  alternateCategories = [],
  additionalLanguages = [],
  collections = [],
  total = 0,
}: {
  locale: Locale;
  beta?: boolean;
  alternate?: string;
  alternateRoot?: string;
  alternateFlag?: string;
  alternateCategories?: string[];
  additionalLanguages?: LanguageOption[];
  collections?: Collection[];
  total?: number;
}) {
  const w = words[locale];
  const { mode, items, copy } = useSelection(locale);
  const params = useSearchParams(),
    pathname = usePathname(),
    router = useRouter();
  const q = params.get("q") || "";
  const search = useRef<HTMLInputElement>(null);
  const previousQuery = useRef(q);
  useEffect(() => {
    // The first render must preserve text entered into the server-rendered input.
    if (previousQuery.current !== q && search.current) search.current.value = q;
    previousQuery.current = q;
  }, [q]);
  const current = categoryKey(categoryFromPath(pathname) || params.get("category") || "");
  const popular = primaryCollections(collections);
  const remaining = collections.filter((collection) => !popular.some((item) => item.key === collection.key));
  const other = locale === "en" ? "km" : "en";
  let languageHref = alternate || `/${other}`;
  if (
    /^\/(?:en|km)(?:\/category\/[^/]+)?\/?$/.test(pathname) &&
    (current || q || params.get("view") === "all")
  ) {
    const counterpart = current && alternateCategories.includes(current) ? current : "";
    const local = catalogPath(other, {
      category: counterpart,
      query: q,
      sort: params.get("sort") || "title",
      all: !counterpart,
    });
    languageHref = alternateRoot?.startsWith("http") ? new URL(local, alternateRoot).href : local;
  }
  return (
    <>
      {/* Only a beta shop says so above the navbar; the live shop starts with the navbar. */}
      {beta ? (
        <div className="notice site-notice" data-ui="true">
          {w.beta}
        </div>
      ) : null}
      <header className="header">
        <Link
          className="wordmark"
          href={`/${locale}`}
          aria-label={locale === "en" ? `${brand.name.en} home` : `ទំព័រដើម${brand.name.km}`}
        >
          <img src={brand.inverseLogo} width="175" height="98" alt={brand.site.seoName || brand.name[locale]} />
        </Link>
        <Form
          lang={locale}
          className="header-search"
          action={`/${locale}#books`}
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            const query = String(new FormData(event.currentTarget).get("q") ?? "");
            const href = catalogPath(locale, { query, all: !query.trim() });
            startStorefrontNavigation(href);
            router.push(href);
          }}
        >
          <Input
            ref={search}
            id="shop-search"
            type="search"
            enterKeyHint="search"
            className="border-0 rounded-none bg-transparent focus-visible:ring-0"
            name="q"
            aria-label={locale === "en" ? "Search the shop" : "ស្វែងរកក្នុងហាង"}
            placeholder={w.search}
            defaultValue={q}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
            }}
          />
          <Button variant="ghost" type="submit" aria-label={locale === "en" ? "Search" : "ស្វែងរក"}>
            <Search size={21} />
          </Button>
        </Form>
        <nav aria-label={locale === "en" ? "Main navigation" : "របាររុករក"}>
          <DropdownMenu modal loop={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="browse-trigger hidden min-[601px]:inline-flex"
                aria-label={locale === "en" ? "Browse categories" : "មើលប្រភេទសៀវភៅ"}
              >
                {locale === "en" ? "Browse" : "មើលសៀវភៅ"}
                <ChevronDown size={16} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              lang={locale}
              align="end"
              sideOffset={12}
              collisionPadding={12}
              className="category-dropdown"
            >
              <DropdownMenuItem textValue={w.all} asChild>
                <Link className="category-all" href={catalogPath(locale, { all: true })}>
                  <span>{w.all}</span>
                  <span>
                    {total}
                    <ArrowRight size={16} />
                  </span>
                </Link>
              </DropdownMenuItem>
              <div className="category-options">
                {[...popular, ...remaining].map((collection) => (
                  <DropdownMenuItem key={collection.key} textValue={collection.label} asChild>
                    <Link
                      href={catalogPath(locale, { category: collection.key })}
                      aria-current={current === collection.key ? "page" : undefined}
                    >
                      <span>{collection.label}</span>
                      <small>{collection.count}</small>
                    </Link>
                  </DropdownMenuItem>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          {additionalLanguages.map(({ code, label, href }) => (
            <a key={code} className="language-switch" lang={code} hrefLang={code} href={href}>
              {label}
            </a>
          ))}
          <a
            className="language-switch"
            hrefLang={brand.site.documentLanguage ? undefined : other}
            href={languageHref}
            aria-label={locale === "en" ? "Switch to Khmer / ខ្មែរ" : "Switch to English"}
          >
            {alternateFlag && (
              <img src={alternateFlag} width={18} height={12} alt="" />
            )}
            <span lang={brand.site.documentLanguage ? undefined : other}>{w.language}</span>
          </a>
          <Link className="cart-link" href={selectionPath(locale, mode)}>
            {mode === "favorites" ? <Heart size={20} /> : <ShoppingBag size={20} />}
            <span className="selection-nav-name">{copy.name}</span>
            <span className="selection-count">({items.reduce((n, item) => n + item.quantity, 0)})</span>
          </Link>
        </nav>
      </header>
    </>
  );
}
