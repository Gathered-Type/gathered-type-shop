"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { StorefrontLink as Link } from "@/components/navigation-progress";
import { Swiper, SwiperSlide } from "swiper/react";
import { EffectCoverflow } from "swiper/modules";
import type { Swiper as SwiperInstance } from "swiper";
import "swiper/css";
import "swiper/css/effect-coverflow";
import {
  ArrowLeft,
  ArrowRight,
  Bus,
  House,
  Pause,
  Play,
  QrCode,
} from "lucide-react";
import { homeFiltered } from "@/domain/discovery";
import { donationText } from "@/domain/donation";
import { useSelection } from "./selection";
import type { FeaturedBook } from "@/server/book-images";
import type { Locale } from "@/domain/types";
import { titleOf } from "@/domain/types";
import { formatMoney } from "@/domain/money";
import { words } from "./i18n";
import { SelectionToggle } from "./selection-toggle";

const ROTATE_MS = 7000;
const TURN_MS = 900;
// Swiper's loop needs spare slides on both sides of the five books, so they are rendered twice.
const COPIES = 2;

export function Hero({
  products,
  locale,
}: {
  products: FeaturedBook[];
  locale: Locale;
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(true);
  // Rotation holds only for keyboard focus inside the carousel and while a cover is being dragged.
  const [focused, setFocused] = useState(false);
  const [held, setHeld] = useState(false);
  const [visible, setVisible] = useState(true);
  const [swiper, setSwiper] = useState<SwiperInstance | null>(null);
  const section = useRef<HTMLElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const elapsed = useRef(0);
  const current = useRef(0);
  // True while the carousel turns to a book chosen here, so Swiper's interim loop indexes are ignored.
  const turning = useRef(false);
  const params = useSearchParams(),
    pathname = usePathname();
  const w = words[locale],
    km = locale === "km";
  const { donationMode } = useSelection(locale);
  const filtered = homeFiltered(params, pathname);
  const count = products.length;
  const p = products[index] || products[0];
  const running =
    !filtered &&
    !paused &&
    !reduced &&
    !focused &&
    !held &&
    visible &&
    count > 1;
  const href = (book: FeaturedBook) =>
    `/${locale}/product/${book.slug[locale] || book.slug.en}`;

  const turnTo = useCallback(
    (i: number) => {
      if (!swiper || swiper.destroyed) return;
      // Turn to whichever copy of the book is nearest, so the carousel goes the short way round.
      const total = count * COPIES,
        from = swiper.realIndex;
      const distance = (slide: number) => {
        const d = (((slide - from) % total) + total) % total;
        return Math.min(d, total - d);
      };
      const target = Array.from(
        { length: COPIES },
        (_, c) => i + c * count,
      ).sort((a, b) => distance(a) - distance(b))[0];
      if (target === from) return;
      turning.current = true;
      swiper.slideToLoop(target, reduced ? 0 : TURN_MS);
    },
    [count, swiper, reduced],
  );
  const select = useCallback(
    (next: number) => {
      if (count < 1) return;
      const i = ((next % count) + count) % count;
      elapsed.current = 0;
      current.current = i;
      setIndex(i);
      // The details change at once; a turn already in progress finishes, then continues to this book.
      if (swiper && !swiper.destroyed && !swiper.animating) turnTo(i);
    },
    [count, swiper, turnTo],
  );

  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const motion = () => setReduced(media.matches);
    const visibility = () => setVisible(document.visibilityState === "visible");
    motion();
    visibility();
    media.addEventListener("change", motion);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      media.removeEventListener("change", motion);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  // The header sits transparently over the top of the hero and shows its sunrise bar once the page scrolls.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".header"),
      el = section.current;
    if (filtered || !header || !el) return;
    const size = () =>
      el.style.setProperty("--header-h", `${header.offsetHeight}px`);
    const place = () => header.toggleAttribute("data-scrolled", scrollY > 8);
    const observer = new ResizeObserver(size);
    size();
    place();
    observer.observe(header);
    addEventListener("scroll", place, { passive: true });
    return () => {
      observer.disconnect();
      removeEventListener("scroll", place);
      header.removeAttribute("data-scrolled");
    };
  }, [filtered]);

  // Automatic rotation keeps its progress when it pauses for hover, focus or a hidden tab.
  useEffect(() => {
    if (reduced) fill.current?.style.setProperty("--progress", "1");
    if (!running) return;
    let frame = 0,
      last = performance.now();
    const step = (now: number) => {
      elapsed.current += now - last;
      last = now;
      const done = Math.min(1, elapsed.current / ROTATE_MS);
      fill.current?.style.setProperty("--progress", done.toFixed(3));
      if (done >= 1) select(current.current + 1);
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [running, reduced, index, select]);

  if (filtered || !p) return null;
  const slides = Array.from({ length: count > 1 ? COPIES : 1 }, () => products)
    .flat()
    .map((book, k) => ({ book, k }));
  return (
    <section
      ref={section}
      className="hero sunrise-hero"
      aria-label={km ? "សៀវភៅពិសេស" : "Featured books"}
      style={{ "--accent-glow": p.imageAccent } as CSSProperties}
    >
      <div className="sunrise-glow" aria-hidden="true" />
      <div className="sunrise-inner">
        <div className="sunrise-copy">
          <h1>{w.headline}</h1>
          <p>{w.intro}</p>
          <div className="sunrise-actions">
            <a className="sunrise-button is-primary" href="#books">
              {w.browse}
              <ArrowRight size={18} aria-hidden="true" />
            </a>
            <a className="sunrise-button" href="#collections">
              {km ? "មើលតាមប្រភេទ" : "Browse categories"}
            </a>
          </div>
          <ul className="sunrise-services">
            <li>
              <House size={18} aria-hidden="true" />
              {w.pickup}
            </li>
            <li>
              <Bus size={18} aria-hidden="true" />
              {w.delivery}
            </li>
            <li>
              <QrCode size={18} aria-hidden="true" />
              {w.payway}
            </li>
          </ul>
        </div>
        <div
          className="hero-feature sunrise-feature"
          role="group"
          aria-roledescription={km ? "កម្រងសៀវភៅ" : "carousel"}
          aria-label={km ? "សៀវភៅពិសេស" : "Featured books"}
          onFocusCapture={(event) => {
            // A mouse click leaves focus on the button without :focus-visible; that should not stop rotation.
            if ((event.target as HTMLElement).matches(":focus-visible"))
              setFocused(true);
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node))
              setFocused(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            if ((event.target as HTMLElement).closest("input, textarea"))
              return;
            event.preventDefault();
            select(index + (event.key === "ArrowRight" ? 1 : -1));
          }}
        >
          {/* The covers are a pointer and touch affordance; the details and controls below carry the same choices for assistive technology. */}
          <div className="sunrise-stage" aria-hidden="true">
            <div className="sunrise-sun" />
            <div className="sunrise-floor" />
            <Swiper
              className="sunrise-coverflow"
              modules={[EffectCoverflow]}
              effect="coverflow"
              coverflowEffect={{
                rotate: 34,
                stretch: "-20%",
                depth: 220,
                modifier: 1,
                scale: 0.9,
                slideShadows: true,
              }}
              loop={count > 1}
              centeredSlides
              slidesPerView="auto"
              speed={TURN_MS}
              grabCursor
              slideToClickedSlide
              watchSlidesProgress
              onSwiper={setSwiper}
              onTouchStart={() => {
                // A drag or swipe takes over from any turn started by the controls.
                turning.current = false;
                setHeld(true);
              }}
              onTouchEnd={() => setHeld(false)}
              onTransitionEnd={(s) => {
                turning.current = false;
                // Catch up with a book chosen mid-turn, or correct a loop that settled elsewhere.
                if (s.realIndex % count !== current.current)
                  turnTo(current.current);
              }}
              onRealIndexChange={(s) => {
                const i = s.realIndex % count;
                if (turning.current || i === current.current) return;
                elapsed.current = 0;
                current.current = i;
                setIndex(i);
              }}
            >
              {slides.map(({ book, k }) => (
                <SwiperSlide key={`${book.id}-${k}`} className="sunrise-slide">
                  {({ isActive }) => (
                    <>
                      <Link
                        className="sunrise-cover"
                        href={href(book)}
                        tabIndex={-1}
                        draggable={false}
                        style={{ backgroundColor: book.imageBackground }}
                        onClick={(event) => {
                          if (!isActive) event.preventDefault();
                        }}
                      >
                        <img
                          src={book.images[0]}
                          alt=""
                          width="900"
                          height="900"
                          draggable={false}
                          style={{ scale: String(book.imageFit) }}
                          fetchPriority={k === 0 ? "high" : undefined}
                        />
                      </Link>
                      {/* A faint floor reflection of the same photo, ground and zoom. */}
                      <span
                        className="sunrise-reflection"
                        style={{ backgroundColor: book.imageBackground }}
                      >
                        <span
                          style={{
                            backgroundImage: `url(${JSON.stringify(book.images[0])})`,
                            scale: String(book.imageFit),
                          }}
                        />
                      </span>
                    </>
                  )}
                </SwiperSlide>
              ))}
            </Swiper>
          </div>
          <div
            className="sunrise-details"
            aria-live={running ? "off" : "polite"}
          >
            <div className="sunrise-book" key={p.id}>
              {/* A fixed two-line title box keeps the price, actions and controls from moving between books. */}
              <h2 className="sunrise-title">
                <Link href={href(p)} title={titleOf(p, locale)}>
                  {titleOf(p, locale)}
                </Link>
              </h2>
              <p className="sunrise-meta">
                {p.author ? <span>{p.author}</span> : null}
                <span className="sunrise-price">
                  {p.ebookOnly
                    ? w.freeEbook
                    : p.price === 0
                      ? w.free
                      : (donationMode ? `${donationText(locale)("donation")} · ` : "") + formatMoney(p.price)}
                </span>
              </p>
            </div>
            <div className="sunrise-book-actions">
              <Link className="sunrise-button is-primary" href={href(p)}>
                {p.ebookOnly ? w.getEbook : km ? "មើលសៀវភៅ" : "View book"}
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <SelectionToggle
                key={p.id}
                product={p}
                locale={locale}
                showLabel
              />
            </div>
          </div>
          {count > 1 ? (
            <div className="sunrise-controls">
              <div
                className="sunrise-progress"
                role="group"
                aria-label={km ? "សៀវភៅពិសេស" : "Featured books"}
              >
                {products.map((book, i) => (
                  <button
                    key={book.id}
                    type="button"
                    className={i < index ? "is-done" : undefined}
                    aria-current={i === index ? "true" : undefined}
                    aria-label={`${i + 1} ${km ? "នៃ" : "of"} ${count}: ${titleOf(book, locale)}`}
                    onClick={() => select(i)}
                  >
                    <span ref={i === index ? fill : undefined} />
                  </button>
                ))}
              </div>
              <span className="sunrise-count" aria-live="off">
                {index + 1} {km ? "នៃ" : "of"} {count}
              </span>
              <div className="sunrise-buttons">
                <button
                  type="button"
                  onClick={() => select(index - 1)}
                  aria-label={km ? "សៀវភៅមុន" : "Previous featured book"}
                >
                  <ArrowLeft size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setPaused((value) => !value)}
                  disabled={reduced}
                  aria-pressed={paused || reduced}
                  aria-label={
                    reduced
                      ? km
                        ? "បិទចលនាដោយស្វ័យប្រវត្តិ"
                        : "Automatic rotation disabled for reduced motion"
                      : paused
                        ? km
                          ? "ចាក់សៀវភៅដោយស្វ័យប្រវត្តិ"
                          : "Play featured books"
                        : km
                          ? "ផ្អាកសៀវភៅដោយស្វ័យប្រវត្តិ"
                          : "Pause featured books"
                  }
                >
                  {paused || reduced ? (
                    <Play size={18} aria-hidden="true" />
                  ) : (
                    <Pause size={18} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => select(index + 1)}
                  aria-label={km ? "សៀវភៅបន្ទាប់" : "Next featured book"}
                >
                  <ArrowRight size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
