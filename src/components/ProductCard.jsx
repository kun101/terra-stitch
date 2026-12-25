import { memo } from 'react';
import { Link } from '../lib/router.jsx';
import { formatPrice } from '../lib/api.js';
import ResponsiveImage from './ResponsiveImage.jsx';
import Stars from './Stars.jsx';

const ProductCard = memo(function ProductCard({ product, loading = 'lazy' }) {
  return (
    <Link
      to={`/product/${product.slug}`}
      className="product-card reveal"
      data-testid="product-card"
      data-slug={product.slug}
    >
      <div className="product-card-media">
        <ResponsiveImage
          data-testid="product-image"
          src={product.image}
          alt={product.name}
          width={1400}
          height={1400}
          sizes="(max-width: 699px) 46vw, (max-width: 999px) 31vw, 270px"
          loading={loading}
          decoding="async"
        />
      </div>
      <div className="product-card-body">
        <p className="product-card-badge">{product.badge}</p>
        <h3>{product.name}</h3>
        <div className="product-card-meta">
          <span>{product.categoryLabel}</span>
          <Stars rating={product.rating} />
        </div>
        <p className="product-card-price">
          {formatPrice(product.price)}
          {product.compareAtPrice ? <s>{formatPrice(product.compareAtPrice)}</s> : null}
        </p>
      </div>
    </Link>
  );
});

export default ProductCard;
