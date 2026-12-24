import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Chart from 'chart.js/auto';
import ProductCard from '../components/ProductCard.jsx';
import Stars from '../components/Stars.jsx';
import { useStore } from '../context/StoreContext.jsx';
import { apiGet, formatPrice } from '../lib/api.js';
import { computeRelated } from '../lib/similarity.js';

const REVIEW_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const RELATIVE_TIME_FORMATTER = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

function parseDateParts(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr));
  if (match) {
    return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  }
  const fallback = new Date(dateStr);
  return {
    year: fallback.getUTCFullYear(),
    month: fallback.getUTCMonth() + 1,
    day: fallback.getUTCDate(),
  };
}

function formatReviewDate(dateStr) {
  const { year, month, day } = parseDateParts(dateStr);
  return REVIEW_DATE_FORMATTER.format(new Date(Date.UTC(year, month - 1, day)));
}

function daysBetween(dateStr, now) {
  const { year, month, day } = parseDateParts(dateStr);
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const reviewUtc = Date.UTC(year, month - 1, day);
  return Math.trunc((todayUtc - reviewUtc) / 86_400_000);
}

function formatRelativeAge(dateStr, now) {
  const { year, month, day } = parseDateParts(dateStr);
  const reviewDate = new Date(year, month - 1, day);
  const diffMs = now.getTime() - reviewDate.getTime();
  const sign = diffMs >= 0 ? -1 : 1;
  const absMs = Math.abs(diffMs);
  const seconds = Math.round(absMs / 1000);
  const minutes = Math.round(seconds / 60);
  const hours = Math.round(minutes / 60);
  const days = Math.round(absMs / 86_400_000);
  const absMonths = Math.abs(
    Math.round(
      (now.getFullYear() - reviewDate.getFullYear()) * 12 +
        (now.getMonth() - reviewDate.getMonth()) +
        (now.getDate() - reviewDate.getDate()) / 30,
    ),
  );
  const years = Math.round(days / 365);

  if (seconds < 45) return sign < 0 ? 'a few seconds ago' : 'in a few seconds';
  if (seconds < 90) return sign < 0 ? 'a minute ago' : 'in a minute';
  if (minutes < 45) return RELATIVE_TIME_FORMATTER.format(sign * minutes, 'minute');
  if (minutes < 90) return sign < 0 ? 'an hour ago' : 'in an hour';
  if (hours < 22) return RELATIVE_TIME_FORMATTER.format(sign * hours, 'hour');
  if (hours < 36) return sign < 0 ? 'a day ago' : 'in a day';
  if (days < 26) return RELATIVE_TIME_FORMATTER.format(sign * days, 'day');
  if (days < 45) return sign < 0 ? 'a month ago' : 'in a month';
  if (absMonths < 11) {
    return absMonths <= 1
      ? sign < 0
        ? 'a month ago'
        : 'in a month'
      : RELATIVE_TIME_FORMATTER.format(sign * absMonths, 'month');
  }
  if (years <= 1) return sign < 0 ? 'a year ago' : 'in a year';
  return RELATIVE_TIME_FORMATTER.format(sign * years, 'year');
}

export default function Product() {
  const { slug } = useParams();
  const { catalog, addToCart } = useStore();
  const [detail, setDetail] = useState(null);
  const [loadStatus, setLoadStatus] = useState('loading');
  const [loadError, setLoadError] = useState(null);
  const [selectedSize, setSelectedSize] = useState('S');
  const [quantity, setQuantity] = useState(1);
  const [showAllReviews, setShowAllReviews] = useState(false);
  const [flash, setFlash] = useState('');
  const canvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    let active = true;
    setLoadStatus('loading');
    setDetail(null);
    setSelectedSize('S');
    setQuantity(1);
    setShowAllReviews(false);
    setFlash('');
    window.scrollTo(0, 0);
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
  }, [slug]);

  useEffect(() => {
    if (!detail || !canvasRef.current) return undefined;
    const history = detail.priceHistory || [];
    const labels = history.map((point) => point.label);
    const prices = history.map((point) => point.price);
    const demand = history.map((point) => point.demand);

    if (!chartRef.current) {
      chartRef.current = new Chart(canvasRef.current, {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: 'Price (USD)',
              data: prices,
              borderColor: '#b4552d',
              backgroundColor: 'rgba(180, 85, 45, 0.12)',
              fill: true,
              tension: 0.35,
              pointRadius: 2,
              borderWidth: 2,
              yAxisID: 'y',
            },
            {
              label: 'Demand index',
              data: demand,
              borderColor: '#7d8a6d',
              borderDash: [5, 4],
              tension: 0.35,
              pointRadius: 0,
              borderWidth: 2,
              yAxisID: 'y1',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 12, usePointStyle: true } },
            tooltip: { backgroundColor: '#2f2a25', padding: 10 },
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: '#7b6f63' } },
            y: {
              beginAtZero: false,
              ticks: { color: '#7b6f63', callback: (value) => `$${value}` },
              grid: { color: 'rgba(123, 111, 99, 0.14)' },
            },
            y1: {
              position: 'right',
              beginAtZero: true,
              max: 100,
              ticks: { color: '#7b6f63' },
              grid: { display: false },
            },
          },
        },
      });
    } else {
      chartRef.current.data.labels = labels;
      chartRef.current.data.datasets[0].data = prices;
      chartRef.current.data.datasets[1].data = demand;
      chartRef.current.update();
    }
    return undefined;
  });

  useEffect(
    () => () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    if (!showAllReviews) return;
    document.querySelectorAll('[data-testid="review-item"]').forEach((node) => {
      void node.offsetHeight;
    });
  });

  const reviewedAt = new Date();
  const reviewRows = (detail?.reviews || []).map((review) => ({
    ...review,
    formattedDate: formatReviewDate(review.date),
    age: formatRelativeAge(review.date, reviewedAt),
    daysOwned: daysBetween(review.date, reviewedAt),
  }));

  const computedRelated = detail ? computeRelated(catalog, detail) : [];
  const related = computedRelated.length
    ? computedRelated
    : (detail?.related || []).map((item) => ({ categoryLabel: 'Stoneware', ...item }));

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

  const sizeInfo = detail.sizes.find((size) => size.code === selectedSize) || detail.sizes[0];
  const unitPrice = detail.price + sizeInfo.priceDelta;
  const visibleReviews = showAllReviews ? reviewRows : reviewRows.slice(0, 5);
  const historyPrices = (detail.priceHistory || []).map((point) => point.price);
  const lowPrice = historyPrices.length ? Math.min(...historyPrices) : detail.price;
  const highPrice = historyPrices.length ? Math.max(...historyPrices) : detail.price;

  const handleSize = (code) => {
    document.querySelectorAll('.size-option').forEach((node) => {
      void node.offsetHeight;
    });
    setSelectedSize(code);
    const nextSize = detail.sizes.find((size) => size.code === code);
    setFlash(nextSize ? `${nextSize.label} selected — ready to add.` : '');
  };

  const handleAddToCart = () => {
    const media = document.querySelector('.product-main-image');
    if (media) void media.getBoundingClientRect();
    document.querySelectorAll('[data-testid="review-item"]').forEach((node) => {
      void node.offsetHeight;
    });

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

  const handleShowAll = () => {
    let measured = 0;
    document.querySelectorAll('[data-testid="review-item"]').forEach((node) => {
      measured += node.offsetHeight;
    });
    const firstReview = document.querySelector('[data-testid="review-item"]');
    if (firstReview) measured += firstReview.getBoundingClientRect().top;
    setShowAllReviews(true);
  };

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
          <img className="studio-note-image" src="/images/collection-header.png" alt="" />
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
              <img
                className="product-main-image"
                data-testid="product-image"
                src={detail.image}
                alt={detail.name}
              />
            </div>
            <div className="product-thumbs" aria-hidden="true">
              <div className="thumb active">
                <img src={detail.image} alt="" loading="lazy" />
              </div>
              <div className="thumb">
                <img src="/images/room-preview.png" alt="" loading="lazy" />
              </div>
              <div className="thumb">
                <img src={detail.image} alt="" loading="lazy" />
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

        <section className="chart-section">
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
          <img
            className="room-preview"
            data-testid="room-preview"
            src="/images/room-preview.png"
            alt={`${detail.name} shown at scale in a studio room`}
            loading="lazy"
          />
        </section>

        <section className="reviews-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Studio notes from owners</p>
              <h2>
                Reviews <span className="review-total">({reviewRows.length})</span>
              </h2>
            </div>
            <div className="review-summary">
              <Stars rating={detail.rating} />
              <span>{detail.rating.toFixed(1)} average</span>
            </div>
          </div>

          <div className="review-list">
            {visibleReviews.map((review) => (
              <article key={review.id} className="review-item" data-testid="review-item">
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
            ))}
          </div>

          {!showAllReviews ? (
            <button type="button" className="btn btn-outline" data-testid="show-all-reviews" onClick={handleShowAll}>
              Show all {reviewRows.length} reviews
            </button>
          ) : (
            <p className="reviews-expanded">Showing all {reviewRows.length} reviews for this piece.</p>
          )}
        </section>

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
