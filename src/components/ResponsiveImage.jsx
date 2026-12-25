import { memo } from 'react';
import { buildSrcSet, getResponsiveWidths, isOptimizableImage } from '../lib/responsiveImage.js';

const ResponsiveImage = memo(function ResponsiveImage({
  src,
  alt,
  width,
  height,
  sizes,
  widths,
  className,
  loading,
  decoding,
  fetchPriority,
  ...rest
}) {
  const imgElement = (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      className={className}
      loading={loading}
      decoding={decoding}
      fetchPriority={fetchPriority}
      {...rest}
    />
  );

  if (!isOptimizableImage(src)) {
    return imgElement;
  }

  const targetWidths = widths && widths.length > 0 ? widths : getResponsiveWidths(width);

  return (
    <picture>
      <source type="image/avif" srcSet={buildSrcSet(src, 'avif', targetWidths)} sizes={sizes} />
      <source type="image/webp" srcSet={buildSrcSet(src, 'webp', targetWidths)} sizes={sizes} />
      {imgElement}
    </picture>
  );
});

export default ResponsiveImage;
