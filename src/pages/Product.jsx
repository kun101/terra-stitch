import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from '../lib/router.jsx';
import ProductCard from '../components/ProductCard.jsx';
import ResponsiveImage from '../components/ResponsiveImage.jsx';
import Stars from '../components/Stars.jsx';
import { useCartActions, useCatalog } from '../context/StoreContext.jsx';
import { apiGet, formatPrice } from '../lib/api.js';
import { computeRelated } from '../lib/similarity.js';
import '../styles/product.css';

const CATEGORY_LABELS = {
  vases: 'Vases',
  tableware: 'Tableware',
  planters: 'Planters',
  sculptural: 'Sculptural',
};

const ROOM_THUMB_WIDTHS = [200, 320];

const REVIEW_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

const RELATIVE_TIME_FORMATTER = new Intl.RelativeTimeFormat('en-US', {
  numeric: 'always',
});

const MS_PER_DAY = 86_400_000;
const INITIAL_REVIEW_COUNT = 5;
const REVIEW_BATCH_SIZE = 12;

const ReviewItem = memo(function ReviewItem({ review }) {
  return (
    <article className="review-item" data-testid="review-item">
      <header>
        <h3 className="review-title">{review.title}</h3>
        <Stars rating={review.rating} label={false} />
      </header>
      <p className="review-body">{review.body}</p>
      <footer>
        <strong>{review.author}</strong>
        <span>{review.location}</span>
        <span>{review.formattedDate}</span>
        <span>{review.age}</span>
        <span>{review.size}</span>
        <span>used for {review.daysOwned} days</span>
        <span>{review.helpful} found this helpful</span>
      </footer>
    </article>
  );
});

function parseLocalDate(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateString || ''));
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  return new Date(dateString);
}

function formatRelativeAge(reviewDate, now) {
  const diffMs = now.getTime() - reviewDate.getTime();
  const absMs = Math.abs(diffMs);
  const sign = diffMs >= 0 ? -1 : 1;

  const seconds = Math.round(absMs / 1000);
  if (seconds < 45) return RELATIVE_TIME_FORMATTER.format(sign * seconds, 'second');

  const minutes = Math.round(seconds / 60);
  if (minutes < 45) return RELATIVE_TIME_FORMATTER.format(sign * minutes, 'minute');

  const hours = Math.round(minutes / 60);
  if (hours < 22) return RELATIVE_TIME_FORMATTER.format(sign * hours, 'hour');

  const days = Math.round(absMs / MS_PER_DAY);
  if (days < 26) return RELATIVE_TIME_FORMATTER.format(sign * Math.max(1, days), 'day');

  if (days < 320) {
    const months = Math.max(1, Math.round(days / 30));
    return RELATIVE_TIME_FORMATTER.format(sign * months, 'month');
  }

  const years = Math.max(1, Math.round(days / 365));
  return RELATIVE_TIME_FORMATTER.format(sign * years, 'year');
}

function computeDaysOwned(reviewDate, now) {
  const nowUtcDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const reviewUtcDay = Date.UTC(reviewDate.getFullYear(), reviewDate.getMonth(), reviewDate.getDate());
  return Math.floor((nowUtcDay - reviewUtcDay) / MS_PER_DAY);
}

function ProductPurchaseControls({ detail }) {
  const { addToCart } = useCartActions();
  const [selectedSize, setSelectedSize] = useState('S');
  const [quantity, setQuantity] = useState(1);
  const [flash, setFlash] = useState('');

  const sizeInfo = detail.sizes.find((size) => size.code === selectedSize) || detail.sizes[0];
  const unitPrice = detail.price + sizeInfo.priceDelta;

  const handleSize = (code) => {
    setSelectedSize(code);
    const nextSize = detail.sizes.find((size) => size.code === code);
    setFlash(nextSize ? `${nextSize.label} selected — ready to add.` : '');
  };

  const handleAddToCart = () => {
    addToCart({
      id: `${detail.slug}-${selectedSize}`,
      slug: detail.slug,
      name: detail.name,
      image: detail.image,
      size: selectedSize,
      price: unitPrice,
      quantity,
    });

    if (window.__tkAnalytics) {
      window.__tkAnalytics.track('add_to_cart', {
        slug: detail.slug,
        name: detail.name,
        size: selectedSize,
        quantity,
        price: unitPrice,
      });
    }
    setFlash(`Added ${quantity} × ${detail.name} (${selectedSize}) to your basket.`);
  };

  return (
    <>
      <p className="product-price" data-testid="product-price">
        {formatPrice(unitPrice)}
        {detail.compareAtPrice ? <s>{formatPrice(detail.compareAtPrice)}</s> : null}
      </p>
      <p className="edition-line" data-testid="edition-sold">
        Batch {detail.edition.batch} · {detail.edition.sold} of {detail.edition.total} sold
      </p>
      <div className="edition-meter" aria-hidden="true">
        <span style={{ width: `${Math.round((detail.edition.sold / detail.edition.total) * 100)}%` }} />
      </div>

      <p className="product-description">{detail.description.split('\n\n')[0]}</p>
      <p className="product-materials">
        {detail.materials.clay} · {detail.materials.glaze} · {detail.materials.finish}
      </p>

      <div className="size-selector">
        <div className="size-label-row">
          <span>Size</span>
          <span className="muted">{sizeInfo.label}</span>
        </div>
        <div className="size-options">
          {detail.sizes.map((size) => (
            <button
              key={size.code}
              type="button"
              className={`size-option${selectedSize === size.code ? ' selected' : ''}`}
              data-testid={`size-${size.code}`}
              aria-pressed={selectedSize === size.code}
              onClick={() => handleSize(size.code)}
            >
              <strong>{size.code}</strong>
              <span>{size.priceDelta ? `+${formatPrice(size.priceDelta)}` : 'base'}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="buy-row">
        <label className="quantity-field" htmlFor="quantity">
          Qty
          <input
            id="quantity"
            data-testid="quantity-input"
            type="number"
            min="1"
            max="99"
            value={quantity}
            onChange={(event) => setQuantity(Math.max(1, Math.min(99, Number(event.target.value) || 1)))}
          />
        </label>
        <button type="button" className="btn btn-clay add-to-cart" data-testid="add-to-cart" onClick={handleAddToCart}>
          Add to basket — {formatPrice(unitPrice * quantity)}
        </button>
      </div>
      <p className="buy-note" role="status">
        {flash || 'Ships within 3–5 days · Free studio shipping over $75'}
      </p>
    </>
  );
}

function ProductReviews({ slug, reviews, reviewCount, rating, renderedAt }) {
  const [showAllReviews, setShowAllReviews] = useState(false);
  const [loadedReviews, setLoadedReviews] = useState(null);
  const [visibleReviewCount, setVisibleReviewCount] = useState(INITIAL_REVIEW_COUNT);
  const activeRef = useRef(true);
  const fetchingRef = useRef(false);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const reviewRows = useMemo(() => {
    const sourceReviews = loadedReviews || reviews;
    if (!sourceReviews?.length) return [];
    const now = renderedAt ? new Date(renderedAt) : new Date();
    return sourceReviews.map((review) => {
      const reviewDate = parseLocalDate(review.date);
      return {
        ...review,
        formattedDate: REVIEW_DATE_FORMATTER.format(reviewDate),
        age: formatRelativeAge(reviewDate, now),
        daysOwned: computeDaysOwned(reviewDate, now),
      };
    });
  }, [loadedReviews, reviews, renderedAt]);

  useEffect(() => {
    if (!showAllReviews || visibleReviewCount >= reviewRows.length) {
      return undefined;
    }
    let cancelled = false;
    let rafId = 0;
    let timeoutId = 0;

    rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        setVisibleReviewCount((count) => Math.min(reviewRows.length, count + REVIEW_BATCH_SIZE));
      }, 0);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
    };
  }, [showAllReviews, visibleReviewCount, reviewRows.length]);

  const visibleReviews = useMemo(
    () => reviewRows.slice(0, visibleReviewCount),
    [reviewRows, visibleReviewCount],
  );

  const handleShowAll = () => {
    setShowAllReviews(true);
    const loadedCount = (loadedReviews || reviews)?.length || 0;
    const expectedCount = reviewCount ?? loadedCount;
    if (loadedCount >= expectedCount || fetchingRef.current) {
      return;
    }
    fetchingRef.current = true;
    apiGet(`/api/products/${slug}`)
      .then((payload) => {
        if (!activeRef.current) return;
        if (Array.isArray(payload?.reviews)) {
          setLoadedReviews(payload.reviews);
        }
      })
      .catch(() => {
        if (!activeRef.current) return;
        fetchingRef.current = false;
        setShowAllReviews(false);
      });
  };

  const totalReviewCount = Math.max(reviewCount ?? 0, reviewRows.length);

  return (
    <section className="reviews-section">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Studio notes from owners</p>
          <h2>
            Reviews <span className="review-total">({totalReviewCount})</span>
          </h2>
        </div>
        <div className="review-summary">
          <Stars rating={rating} />
          <span>{rating.toFixed(1)} average</span>
        </div>
      </div>

      <div className="review-list">
        {visibleReviews.map((review) => (
          <ReviewItem key={review.id} review={review} />
        ))}
      </div>

      {!showAllReviews ? (
        <button type="button" className="btn btn-outline" data-testid="show-all-reviews" onClick={handleShowAll}>
          Show all {totalReviewCount} reviews
        </button>
      ) : (
        <p className="reviews-expanded">Showing all {totalReviewCount} reviews for this piece.</p>
      )}
    </section>
  );
}

export default function Product() {
  const { slug } = useParams();
  const { catalog, initialData } = useCatalog();
  const hasInitialProductMatch = initialData?.productSlug === slug;
  const [detail, setDetail] = useState(() => (hasInitialProductMatch ? initialData.product : null));
  const [loadStatus, setLoadStatus] = useState(() => {
    if (!hasInitialProductMatch) return 'loading';
    return initialData.product ? 'ready' : 'error';
  });
  const [loadError, setLoadError] = useState(() =>
    hasInitialProductMatch && !initialData.product ? { status: 404 } : null,
  );
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const chartSectionRef = useRef(null);

  useEffect(() => {
    if (detail && detail.slug === slug && loadStatus === 'ready') {
      return undefined;
    }
    if (initialData?.productSlug === slug && initialData?.product === null && loadStatus === 'error') {
      return undefined;
    }
    let active = true;
    setLoadStatus('loading');
    setDetail(null);
    setLoadError(null);
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
    apiGet(`/api/products/${slug}`)
      .then((payload) => {
        if (!active) return;
        setDetail(payload);
        setLoadStatus('ready');
      })
      .catch((error) => {
        if (!active) return;
        setLoadError(error);
        setLoadStatus('error');
      });
    return () => {
      active = false;
    };
  }, [slug, initialData?.productSlug]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const section = chartSectionRef.current;
    if (!detail || !canvas || !section) {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
      return undefined;
    }

    let cancelled = false;
    let observer = null;
    let idleId = null;
    let timeoutId = null;

    const loadAndRenderChart = () => {
      if (cancelled) return;
      import('../lib/priceChart.js')
        .then(({ renderPriceChart }) => {
          if (cancelled || canvasRef.current !== canvas) return;
          chartRef.current = renderPriceChart(canvas, chartRef.current, detail.priceHistory);
        })
        .catch(() => {});
    };

    const scheduleChartLoad = () => {
      if (cancelled) return;
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(
          () => {
            idleId = null;
            loadAndRenderChart();
          },
          { timeout: 200 },
        );
      } else {
        timeoutId = window.setTimeout(() => {
          timeoutId = null;
          loadAndRenderChart();
        }, 0);
      }
    };

    if (chartRef.current && chartRef.current.canvas === canvas) {
      loadAndRenderChart();
    } else if (typeof IntersectionObserver === 'undefined') {
      loadAndRenderChart();
    } else {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer?.disconnect();
            observer = null;
            scheduleChartLoad();
          }
        },
        { rootMargin: '400px 0px' },
      );
      observer.observe(section);
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (idleId !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
    };
  }, [detail]);

  useEffect(
    () => () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    },
    [],
  );

  const hasInitialRelated =
    initialData?.productSlug === slug &&
    Array.isArray(initialData?.productRelated) &&
    initialData.productRelated.length > 0;

  const related = useMemo(() => {
    if (hasInitialRelated) return initialData.productRelated;
    if (!detail) return [];
    const computedRelated = computeRelated(catalog, detail);
    if (computedRelated.length) return computedRelated;
    if (detail.related?.length) {
      const catalogBySlug = new Map(catalog.map((item) => [item.slug, item]));
      return detail.related.map((item) => {
        const match = catalogBySlug.get(item.slug);
        return {
          categoryLabel: match?.categoryLabel || CATEGORY_LABELS[item.category] || 'Stoneware',
          compareAtPrice: match?.compareAtPrice ?? item.compareAtPrice ?? null,
          ...item,
        };
      });
    }
    return [];
  }, [hasInitialRelated, initialData?.productRelated, detail, catalog]);

  if (loadStatus === 'error') {
    return (
      <div className="container product-missing">
        <p className="eyebrow">Missing from the shelf</p>
        <h1>{loadError?.status === 404 ? 'That piece has left the studio.' : 'We could not load this piece.'}</h1>
        <p>
          It may have sold out, or the link may be a little off. The rest of the collection is still warm from the
          kiln.
        </p>
        <Link className="btn btn-clay" to="/shop">
          Back to the collection
        </Link>
      </div>
    );
  }

  if (loadStatus === 'loading' || !detail) {
    return (
      <div className="container product-loading">
        <p className="eyebrow">Terra &amp; Kiln</p>
        <h1>Bringing the piece down from the shelf…</h1>
      </div>
    );
  }

  const historyPrices = (detail.priceHistory || []).map((point) => point.price);
  const lowPrice = historyPrices.length ? Math.min(...historyPrices) : detail.price;
  const highPrice = historyPrices.length ? Math.max(...historyPrices) : detail.price;

  return (
    <div className="product-page">
      <div className="container">
        <nav className="breadcrumbs" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span>/</span>
          <Link to="/shop">Shop</Link>
          <span>/</span>
          <Link to={`/shop?category=${detail.category}`}>{detail.categoryLabel}</Link>
          <span>/</span>
          <span aria-current="page">{detail.name}</span>
        </nav>

        <div className="studio-note">
          <ResponsiveImage
            className="studio-note-image"
            src="/images/collection-header.png"
            alt=""
            width={1400}
            height={1400}
            sizes="(max-width: 1180px) 100vw, 1140px"
            fetchPriority="high"
          />
          <div className="studio-note-scrim" aria-hidden="true" />
          <div className="container studio-note-copy">
            <p className="eyebrow">Small batch · Mendocino Coast</p>
            <p className="studio-note-title">
              A quiet object, thrown slowly, trimmed by hand, and fired twice in the coastal studio kiln.
            </p>
            <p className="studio-note-lede">
              Each piece is weighed, trimmed, and signed at the wheel. No two are identical, and that is the point.
            </p>
            <p className="studio-note-meta">
              {detail.materials.clay} · {detail.materials.glaze} · {detail.materials.finish}
            </p>
          </div>
        </div>

        <div className="product-layout">
          <div className="product-visual">
            <div className="product-media">
              <ResponsiveImage
                className="product-main-image"
                data-testid="product-image"
                src={detail.image}
                alt={detail.name}
                width={1400}
                height={1400}
                sizes="(max-width: 980px) 92vw, 560px"
                fetchPriority="low"
              />
            </div>
            <div className="product-thumbs" aria-hidden="true">
              <div className="thumb active">
                <ResponsiveImage
                  src={detail.image}
                  alt=""
                  width={1400}
                  height={1400}
                  sizes="76px"
                  loading="lazy"
                  decoding="async"
                />
              </div>
              <div className="thumb">
                <ResponsiveImage
                  src="/images/room-preview.png"
                  alt=""
                  width={1600}
                  height={1200}
                  sizes="76px"
                  widths={ROOM_THUMB_WIDTHS}
                  loading="lazy"
                  decoding="async"
                />
              </div>
              <div className="thumb">
                <ResponsiveImage
                  src={detail.image}
                  alt=""
                  width={1400}
                  height={1400}
                  sizes="76px"
                  loading="lazy"
                  decoding="async"
                />
              </div>
            </div>
          </div>

          <div className="product-info">
            <p className="eyebrow">
              {detail.badge} · {detail.sku}
            </p>
            <h1 data-testid="product-title">{detail.name}</h1>
            <div className="rating-row">
              <span className="rating-value" data-testid="rating-average">
                {detail.rating.toFixed(1)}
              </span>
              <Stars rating={detail.rating} />
              <span className="rating-count">{detail.reviewCount} reviews</span>
            </div>
            <ProductPurchaseControls key={detail.slug} detail={detail} />

            <dl className="spec-list">
              <div>
                <dt>Dimensions</dt>
                <dd>
                  {detail.attributes.heightCm} × {detail.attributes.widthCm} cm
                </dd>
              </div>
              <div>
                <dt>Weight</dt>
                <dd>{detail.attributes.weightKg} kg</dd>
              </div>
              <div>
                <dt>Care</dt>
                <dd>{detail.attributes.dishwasherSafe ? 'Dishwasher safe' : 'Hand wash'}</dd>
              </div>
              <div>
                <dt>Edition</dt>
                <dd>Batch of {detail.edition.total}</dd>
              </div>
            </dl>
          </div>
        </div>

        <section className="chart-section" ref={chartSectionRef}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">Past twelve months</p>
              <h2>Price &amp; demand history</h2>
            </div>
            <p className="chart-note">
              Range {formatPrice(lowPrice)} – {formatPrice(highPrice)}
            </p>
          </div>
          <div className="chart-card" data-testid="price-chart">
            <canvas ref={canvasRef} height="280" />
          </div>
        </section>

        <section className="room-section">
          <div className="room-copy">
            <p className="eyebrow">In the studio</p>
            <h2>Scale, in a real room</h2>
            <p className="muted">
              Photographed on the studio table beside a large moon jar. The {detail.name.toLowerCase()} reads as a
              quiet anchor on a console or a generous presence on a dining table.
            </p>
            <p className="muted">
              Room preview shows the piece at {detail.attributes.heightCm} cm tall next to a 42 cm vessel.
            </p>
          </div>
          <ResponsiveImage
            className="room-preview"
            data-testid="room-preview"
            src="/images/room-preview.png"
            alt={`${detail.name} shown at scale in a studio room`}
            width={1600}
            height={1200}
            sizes="(max-width: 980px) 92vw, 660px"
            loading="lazy"
            decoding="async"
          />
        </section>

        <ProductReviews
          key={detail.slug}
          slug={detail.slug}
          reviews={detail.reviews}
          reviewCount={detail.reviewCount}
          rating={detail.rating}
          renderedAt={initialData?.renderedAt}
        />

        <section className="related-section" data-testid="related-products">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Same shelf, different mood</p>
              <h2>Related pieces</h2>
            </div>
          </div>
          <div className="product-grid related-grid">
            {related.map((item) => (
              <ProductCard key={item.slug} product={item} loading="lazy" />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
