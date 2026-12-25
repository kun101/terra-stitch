import { startTransition, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from '../lib/router.jsx';
import Icon from '../components/Icon.jsx';
import ProductCard from '../components/ProductCard.jsx';
import ResponsiveImage from '../components/ResponsiveImage.jsx';
import { useCatalog, useConfig } from '../context/StoreContext.jsx';
import { searchCatalog } from '../lib/fuzzy.js';
import '../styles/shop.css';

const CATEGORY_FILTERS = [
  { id: 'all', label: 'All pieces', testId: 'category-all' },
  { id: 'vases', label: 'Vases', testId: 'category-vases' },
  { id: 'tableware', label: 'Tableware', testId: 'category-tableware' },
  { id: 'planters', label: 'Planters', testId: 'category-planters' },
  { id: 'sculptural', label: 'Sculptural', testId: 'category-sculptural' },
];

function compareFeatured(a, b) {
  return (
    (b.featured ? 1 : 0) - (a.featured ? 1 : 0) ||
    (a.featuredRank ?? 999) - (b.featuredRank ?? 999) ||
    a.slug.localeCompare(b.slug)
  );
}

function isFeaturedSorted(items) {
  for (let i = 1; i < items.length; i += 1) {
    if (compareFeatured(items[i - 1], items[i]) > 0) return false;
  }
  return true;
}

export default function Shop() {
  const { config } = useConfig();
  const { catalog, status, ensureCatalog } = useCatalog();
  const [params] = useSearchParams();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('featured');

  useEffect(() => {
    ensureCatalog();
  }, [ensureCatalog]);

  useEffect(() => {
    const fromUrl = params.get('category');
    if (fromUrl && CATEGORY_FILTERS.some((filter) => filter.id === fromUrl)) {
      setCategory(fromUrl);
    }
  }, [params]);

  const deferredQuery = useDeferredValue(query);
  const { rows, suggestion } = useMemo(() => searchCatalog(catalog, deferredQuery), [catalog, deferredQuery]);

  const visible = useMemo(() => {
    const filtered = category === 'all' ? rows : rows.filter((product) => product.category === category);

    if (sort === 'price-asc') {
      return filtered.slice().sort((a, b) => a.price - b.price || a.slug.localeCompare(b.slug));
    }
    if (sort === 'price-desc') {
      return filtered.slice().sort((a, b) => b.price - a.price || a.slug.localeCompare(b.slug));
    }
    if (sort === 'rating') {
      return filtered.slice().sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
    }
    if (isFeaturedSorted(filtered)) {
      return filtered;
    }
    return filtered.slice().sort(compareFeatured);
  }, [rows, category, sort]);

  const activeLabel = CATEGORY_FILTERS.find((filter) => filter.id === category)?.label || 'All pieces';

  return (
    <div className="shop-page">
      <section className="collection-banner">
        <ResponsiveImage
          className="collection-banner-image"
          src={config?.collectionImage || '/images/collection-header.png'}
          alt="Four stoneware vessels arranged on a studio plinth"
          width={1400}
          height={1400}
          sizes="100vw"
          fetchPriority="high"
        />
        <div className="collection-banner-scrim" aria-hidden="true" />
        <div className="collection-banner-copy">
          <div className="container">
            <p className="eyebrow">The studio shelf</p>
            <h1>Stoneware for the table, the shelf, and the windowsill.</h1>
            <p className="collection-lede">
              Every piece is thrown, trimmed, and glazed by hand in the Mendocino studio. Small runs, quieter forms,
              and glazes mixed at the wheel.
            </p>
          </div>
        </div>
      </section>

      <div className="container shop-body">
        <div className="shop-toolbar">
          <div className="search-block">
            <label htmlFor="shop-search" className="search-label">
              Search the collection
            </label>
            <div className="search-field">
              <Icon name="magnifying-glass" />
              <input
                id="shop-search"
                data-testid="search-input"
                type="search"
                placeholder="Try “terracotta”, “bowl”, or “planter”"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                autoComplete="off"
              />
              {query ? (
                <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="Clear search">
                  <Icon name="xmark" />
                </button>
              ) : null}
            </div>
            <p className="search-suggestion" data-testid="search-suggestion">
              {suggestion || '\u00a0'}
            </p>
          </div>

          <div className="sort-block">
            <label htmlFor="shop-sort">Sort by</label>
            <select
              id="shop-sort"
              data-testid="sort-select"
              value={sort}
              onChange={(event) => {
                const nextSort = event.target.value;
                startTransition(() => setSort(nextSort));
              }}
            >
              <option value="featured">Featured</option>
              <option value="price-asc">Price: low to high</option>
              <option value="price-desc">Price: high to low</option>
              <option value="rating">Top rated</option>
            </select>
          </div>
        </div>

        <div className="filter-row">
          <div className="filter-chips" role="group" aria-label="Filter by category">
            {CATEGORY_FILTERS.map((filter) => (
              <button
                key={filter.id}
                type="button"
                data-testid={filter.testId}
                className={category === filter.id ? 'chip active' : 'chip'}
                aria-pressed={category === filter.id}
                onClick={() => startTransition(() => setCategory(filter.id))}
              >
                {filter.label}
              </button>
            ))}
          </div>
          <p className="results-count" data-testid="results-count">
            {visible.length} {visible.length === 1 ? 'piece' : 'pieces'} · {activeLabel}
          </p>
        </div>

        <div className="product-grid shop-grid" data-testid="product-grid">
          {visible.map((product) => (
            <ProductCard key={product.slug} product={product} loading="lazy" />
          ))}
        </div>

        {status === 'loading' && visible.length === 0 ? <p className="empty-state">Warming up the kiln…</p> : null}

        {visible.length === 0 && status === 'ready' ? (
          <div className="empty-state">
            <h2>Nothing quite matches yet</h2>
            <p>Try a broader word, or browse the full collection.</p>
            <button
              type="button"
              className="btn btn-clay"
              onClick={() => {
                setQuery('');
                startTransition(() => setCategory('all'));
              }}
            >
              Reset filters
            </button>
          </div>
        ) : null}

        {catalog.length > 0 ? (
          <p className="shop-footnote">
            Showing {visible.length} of {catalog.length} pieces from the current firing. {' '}
            <Link to="/product/terracotta-vessel">Meet the terracotta vessel</Link> — the piece that started the
            studio.
          </p>
        ) : null}
      </div>
    </div>
  );
}
