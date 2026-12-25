import { createContext, useContext, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link } from '../lib/router.jsx';
import Icon from '../components/Icon.jsx';
import ProductCard from '../components/ProductCard.jsx';
import ResponsiveImage from '../components/ResponsiveImage.jsx';
import Stars from '../components/Stars.jsx';
import { useCatalog, useConfig } from '../context/StoreContext.jsx';
import { apiGet, apiPost } from '../lib/api.js';
import { buildRecommendationBoard, warmCatalogIndex } from '../lib/fuzzy.js';
import '../styles/home.css';

const NewsletterDraftContext = createContext(null);

function NewsletterDraftProvider({ children }) {
  const [emailDraft, setEmailDraft] = useState('');
  const value = useMemo(() => ({ emailDraft, setEmailDraft }), [emailDraft]);
  return <NewsletterDraftContext.Provider value={value}>{children}</NewsletterDraftContext.Provider>;
}

function useNewsletterDraft() {
  const value = useContext(NewsletterDraftContext);
  if (!value) throw new Error('useNewsletterDraft must be used inside NewsletterDraftProvider');
  return value;
}

function FeaturedCarousel({ slides }) {
  const [carouselIndex, setCarouselIndex] = useState(0);
  const [visitedSlides, setVisitedSlides] = useState(() => new Set([0]));

  const safeIndex = slides.length ? carouselIndex % slides.length : 0;
  const activeSlide = slides[safeIndex];

  const goNext = () => {
    if (!slides.length) return;
    const nextIndex = (safeIndex + 1) % slides.length;
    setCarouselIndex(nextIndex);
    setVisitedSlides((prev) => (prev.has(nextIndex) ? prev : new Set(prev).add(nextIndex)));
  };

  const goPrev = () => {
    if (!slides.length) return;
    const nextIndex = (safeIndex - 1 + slides.length) % slides.length;
    setCarouselIndex(nextIndex);
    setVisitedSlides((prev) => (prev.has(nextIndex) ? prev : new Set(prev).add(nextIndex)));
  };

  return (
    <section className="section carousel-section">
      <div className="container">
        <div className="section-heading">
          <div>
            <p className="eyebrow">The autumn collection</p>
            <h2>Featured pieces</h2>
          </div>
          <div className="carousel-controls">
            <button type="button" data-testid="carousel-prev" className="round-button" onClick={goPrev} aria-label="Previous featured piece">
              <Icon name="arrow-left" />
            </button>
            <button type="button" data-testid="carousel-next" className="round-button" onClick={goNext} aria-label="Next featured piece">
              <Icon name="arrow-right" />
            </button>
          </div>
        </div>

        <div className="featured-carousel" data-testid="featured-carousel">
          <div className="carousel-track" style={{ transform: `translateX(-${safeIndex * 100}%)` }}>
            {slides.length === 0 ? (
              <article className="carousel-slide" data-testid="carousel-slide">
                <div className="carousel-slide-media" />
                <div className="carousel-copy">
                  <p className="eyebrow">Loading the shelf</p>
                  <h3>Pieces are coming out of the kiln…</h3>
                </div>
              </article>
            ) : (
              slides.map((slide, index) => {
                const shouldLoadImage = index === safeIndex || visitedSlides.has(index);
                return (
                  <article className="carousel-slide" data-testid="carousel-slide" key={slide.slug}>
                    <div className="carousel-slide-media">
                      {shouldLoadImage ? (
                        <ResponsiveImage
                          src={slide.image}
                          alt={slide.name}
                          width={1400}
                          height={1400}
                          sizes="(max-width: 640px) 92vw, 600px"
                          loading={index === 0 ? 'lazy' : 'eager'}
                          decoding="async"
                        />
                      ) : null}
                    </div>
                    <div className="carousel-copy">
                      <p className="eyebrow">{slide.badge}</p>
                      <h3>{slide.name}</h3>
                      <p>{slide.shortDescription}</p>
                      <div className="carousel-meta">
                        <Stars rating={slide.rating} />
                        <span>{slide.reviewCount} reviews</span>
                      </div>
                      <Link className="text-link" to={`/product/${slide.slug}`}>
                        View piece <Icon name="arrow-right" />
                      </Link>
                    </div>
                  </article>
                );
              })
            )}
          </div>
          <div className="carousel-dots" aria-hidden="true">
            {slides.map((slide, index) => (
              <span key={slide.slug} className={index === safeIndex ? 'dot active' : 'dot'} />
            ))}
          </div>
        </div>

        {activeSlide ? (
          <p className="featured-caption">
            Now showing <strong>{activeSlide.name}</strong> — {activeSlide.categoryLabel.toLowerCase()}
            {activeSlide.edition?.batch ? ` from batch ${activeSlide.edition.batch}` : ''}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function PairingSection({ catalog, initialPairs }) {
  const { emailDraft } = useNewsletterDraft();
  const deferredEmailDraft = useDeferredValue(emailDraft);

  const useInitialPairs =
    !deferredEmailDraft.trim() && Array.isArray(initialPairs) && initialPairs.length > 0;
  const pairs = useMemo(
    () =>
      useInitialPairs
        ? initialPairs
        : buildRecommendationBoard(catalog, deferredEmailDraft).pairs.slice(0, 3),
    [useInitialPairs, initialPairs, catalog, deferredEmailDraft],
  );

  return (
    <section className="section pairing-section">
      <div className="container pairing-inner">
        <div>
          <p className="eyebrow">Studio pairings</p>
          <h2>Chosen for your shelf</h2>
          <p className="muted">
            A quiet recommendation pulled from glaze families, forms, and the way pieces tend to leave the studio
            together.
          </p>
        </div>
        <ul className="pairing-list">
          {pairs.map((pair) => (
            <li key={pair.slug}>
              <Link to={`/product/${pair.slug}`}>
                <span>{pair.name}</span>
                <span className="pairing-price">{pair.priceLabel}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function TestimonialsSection({ testimonials }) {
  return (
    <section className="section testimonials-section" id="testimonials">
      <div className="container">
        <div className="section-heading">
          <div>
            <p className="eyebrow">From the people who use them</p>
            <h2>Kind words</h2>
          </div>
        </div>
        <div className="testimonials" data-testid="testimonials">
          {testimonials.map((testimonial) => (
            <figure key={testimonial.id}>
              <div className="testimonial-stars">
                <Stars rating={testimonial.rating} />
              </div>
              <blockquote>{testimonial.quote}</blockquote>
              <figcaption>
                <strong>{testimonial.name}</strong>
                <span>{testimonial.location}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}

function NewsletterSection() {
  const { emailDraft, setEmailDraft } = useNewsletterDraft();
  const [newsletterState, setNewsletterState] = useState('idle');
  const [newsletterMessage, setNewsletterMessage] = useState('');

  const handleNewsletter = (event) => {
    event.preventDefault();
    if (!emailDraft.trim()) {
      setNewsletterState('error');
      setNewsletterMessage('Please enter your email address.');
      return;
    }
    setNewsletterState('loading');
    apiPost('/api/newsletter', { email: emailDraft })
      .then(() => {
        setNewsletterState('done');
        setNewsletterMessage('You are on the list. Studio notes arrive once a month, never more.');
        setEmailDraft('');
      })
      .catch((error) => {
        setNewsletterState('error');
        setNewsletterMessage(error.payload?.error || 'Something went wrong. Please try again.');
      });
  };

  return (
    <section className="newsletter-section" id="newsletter">
      <div className="container newsletter-inner">
        <div>
          <p className="eyebrow">Studio notes</p>
          <h2>First look at each glaze run</h2>
          <p className="muted">
            One short letter a month: what came out of the kiln, what is nearly gone, and occasional seconds at
            studio prices.
          </p>
        </div>
        <form className="newsletter-form" onSubmit={handleNewsletter}>
          <label htmlFor="newsletter-email">Email address</label>
          <div className="newsletter-row">
            <input
              id="newsletter-email"
              data-testid="newsletter-email"
              type="email"
              name="email"
              placeholder="you@example.com"
              autoComplete="email"
              value={emailDraft}
              onChange={(event) => setEmailDraft(event.target.value)}
            />
            <button type="submit" className="btn btn-clay" data-testid="newsletter-submit" disabled={newsletterState === 'loading'}>
              {newsletterState === 'loading' ? 'Joining…' : 'Join the list'}
            </button>
          </div>
          <p className="newsletter-message" data-testid="newsletter-message" role="status">
            {newsletterMessage || 'No spam. Unsubscribe whenever you like.'}
          </p>
        </form>
      </div>
    </section>
  );
}

export default function Home() {
  const { config } = useConfig();
  const { catalog, ensureCatalog, initialData } = useCatalog();
  const hasInitialTestimonials = Array.isArray(initialData?.testimonials);
  const [testimonials, setTestimonials] = useState(() => (hasInitialTestimonials ? initialData.testimonials : []));

  useEffect(() => {
    if (catalog.length === 0) {
      ensureCatalog();
      return;
    }
    if (!catalog.some((product) => product.edition)) {
      ensureCatalog({ force: true });
    }
  }, [catalog, ensureCatalog]);

  useEffect(() => {
    if (catalog.length === 0 || typeof window === 'undefined') return undefined;

    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(() => {
        warmCatalogIndex(catalog);
      });
      return () => {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleId);
        }
      };
    }

    const timeoutId = window.setTimeout(() => {
      warmCatalogIndex(catalog);
    }, 200);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [catalog]);

  useEffect(() => {
    if (testimonials.length > 0) return undefined;
    let active = true;
    apiGet('/api/testimonials')
      .then((payload) => {
        if (active) setTestimonials(payload.testimonials || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [testimonials.length]);

  const featured = useMemo(
    () =>
      catalog
        .filter((product) => product.featured)
        .sort((a, b) => (a.featuredRank ?? 99) - (b.featuredRank ?? 99))
        .slice(0, 5),
    [catalog],
  );
  const newest = useMemo(
    () =>
      catalog
        .filter((product) => product.isNew)
        .slice()
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, 8),
    [catalog],
  );

  const slides = useMemo(() => (featured.length ? featured : catalog.slice(0, 5)), [featured, catalog]);
  const newArrivals = useMemo(() => (newest.length ? newest : catalog.slice(0, 8)), [newest, catalog]);

  return (
    <div className="home">
      <section className="hero" data-testid="hero">
        <ResponsiveImage
          className="hero-image"
          src={config?.heroImage || '/images/hero.png'}
          alt="A row of hand-thrown stoneware vessels on a studio shelf"
          width={2400}
          height={1350}
          sizes="100vw"
          fetchPriority="high"
        />
        <div className="hero-scrim" aria-hidden="true" />
        <div className="hero-copy">
          <p className="eyebrow">Small-batch ceramics · Mendocino Coast</p>
          <h1>Objects for slow mornings and long tables.</h1>
          <p className="hero-lede">
            Stoneware thrown by hand, glazed in small runs, and fired slowly in the studio kiln. Made to be used,
            not just admired.
          </p>
          <div className="hero-actions">
            <Link to="/shop" className="btn btn-clay">
              Shop the collection
            </Link>
            <a href="#new-arrivals" className="btn btn-ghost">
              See what&apos;s new
            </a>
          </div>
        </div>
      </section>

      <FeaturedCarousel slides={slides} />

      <section className="section arrivals-section" id="new-arrivals">
        <div className="container">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Fresh from the kiln</p>
              <h2>New arrivals</h2>
            </div>
            <Link className="text-link" to="/shop">
              Shop all 48 pieces <Icon name="arrow-right" />
            </Link>
          </div>
          <div className="product-grid arrivals-grid" data-testid="new-arrivals">
            {newArrivals.map((product) => (
              <ProductCard key={product.slug} product={product} loading="lazy" />
            ))}
          </div>
        </div>
      </section>

      <NewsletterDraftProvider>
        <PairingSection catalog={catalog} initialPairs={initialData?.homePairs} />
        <TestimonialsSection testimonials={testimonials} />
        <NewsletterSection />
      </NewsletterDraftProvider>
    </div>
  );
}
