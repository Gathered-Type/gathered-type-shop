"use client";
import { useState } from "react";
import type { Locale } from "@/domain/types";
import { Button } from "./ui/button";
import { NewBookBadge } from "./new-book-badge";

export function BookGallery({
  images,
  backgrounds,
  title,
  locale,
  isNew = false,
}: {
  images: string[];
  backgrounds: string[];
  title: string;
  locale: Locale;
  isNew?: boolean;
}) {
  const [selected, setSelected] = useState(0);
  return (
    <div
      className="product-gallery"
      aria-label={locale === "en" ? "Book images" : "រូបភាពសៀវភៅ"}
    >
      <div
        className="product-main-image"
        style={{ backgroundColor: backgrounds[selected] || "#ebebeb" }}
      >
        {isNew ? <NewBookBadge locale={locale} /> : null}
        {images[selected] ? (
          <img
            src={images[selected]}
            alt={title}
            width="900"
            height="900"
            fetchPriority="high"
          />
        ) : (
          <span>{title}</span>
        )}
      </div>
      {images.length > 1 ? (
        <div className="product-thumbnails">
          {images.map((image, index) => (
            <Button
              variant="outline"
              type="button"
              key={image}
              aria-label={`${locale === "en" ? "View image" : "មើលរូបភាព"} ${index + 1}: ${title}`}
              aria-pressed={index === selected}
              onClick={() => setSelected(index)}
            >
              <img src={image} alt="" width="72" height="72" loading="lazy" />
            </Button>
          ))}
        </div>
      ) : null}
      {images.length > 1 ? (
        <span className="sr-only" aria-live="polite">
          {locale === "en"
            ? `Image ${selected + 1} of ${images.length}`
            : `រូបភាព ${selected + 1} នៃ ${images.length}`}
        </span>
      ) : null}
    </div>
  );
}
