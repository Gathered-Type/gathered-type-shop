"use client";
import { usePathname } from "next/navigation";
import { BookOpen } from "./ui/preserved-icons";
import { Header } from "./storefront-header";
import { Footer } from "./shop";
import type { Locale } from "@/domain/types";
import type { Collection } from "@/domain/discovery";
export type MissingPageBook = {
  id: string;
  title: string;
  href: string;
  image: string;
  background: string;
  fit: number;
};
export type MissingPageMenus = Record<
  Locale,
  {
    collections: Collection[];
    total: number;
    root: string;
    books: MissingPageBook[];
  }
>;
export function MissingPage({
  fallbackLocale,
  menus,
  flags,
  beta,
}: {
  fallbackLocale: Locale;
  menus: MissingPageMenus;
  flags: Record<Locale, string>;
  beta: boolean;
}) {
  const path = usePathname();
  const locale: Locale = /^\/en(?:\/|$)/.test(path)
    ? "en"
    : /^\/km(?:\/|$)/.test(path)
      ? "km"
      : fallbackLocale;
  const km = locale === "km",
    other = km ? "en" : "km";
  const menu = menus[locale];
  return (
    <div lang={locale}>
      <Header
        locale={locale}
        beta={beta}
        collections={menu.collections}
        total={menu.total}
        alternate={menus[other].root}
        alternateRoot={menus[other].root}
        alternateFlag={flags[other]}
      />
      <main id="main" className="missing-page">
        <section className="missing-field" aria-labelledby="missing-title">
          <BookOpen size={36} aria-hidden="true" />
          <h1 id="missing-title">
            {km ? "រកមិនឃើញទំព័រនេះ" : "We couldn’t find that page"}
          </h1>
          <p>
            {km
              ? "តំណនេះអាចត្រូវបានផ្លាស់ប្តូរ។ សូមស្វែងរកសៀវភៅ ឬមើលសៀវភៅទាំងអស់។"
              : "The link may be old or mistyped. Search for a title, author or ISBN above, or browse every book."}
          </p>
          <div className="recovery-actions">
            <a
              className="sunrise-button is-primary"
              href={menu.root + "?view=all"}
            >
              {km ? "មើលសៀវភៅទាំងអស់" : "Browse all books"}
            </a>
            <a className="sunrise-button" href={menu.root}>
              {km ? "ទំព័រដើម" : "Back to home"}
            </a>
          </div>
        </section>
        {menu.books.length ? (
          <section className="missing-books" aria-labelledby="missing-books">
            <h2 id="missing-books">{km ? "សៀវភៅថ្មីបំផុត" : "Latest books"}</h2>
            <ul>
              {menu.books.map((book) => (
                <li key={book.id}>
                  <a href={book.href}>
                    <span
                      className="missing-cover"
                      style={{ backgroundColor: book.background }}
                    >
                      <img
                        src={book.image}
                        alt=""
                        width="600"
                        height="600"
                        loading="lazy"
                        style={{ scale: String(book.fit) }}
                      />
                    </span>
                    <span className="missing-book-title">{book.title}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
      <Footer locale={locale} />
    </div>
  );
}
