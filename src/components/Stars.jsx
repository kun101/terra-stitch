import { memo } from 'react';

const STAR_OFFSETS = [32, 765.09, 1498.18, 2231.27, 2964.36];

const Stars = memo(function Stars({ rating, label = true }) {
  const rounded = Math.round(rating * 2) / 2;
  const icons = [];
  for (let index = 1; index <= 5; index += 1) {
    if (rounded >= index) icons.push('star');
    else if (rounded >= index - 0.5) icons.push('star-half-stroke');
    else icons.push('star-regular');
  }
  return (
    <span className="stars" aria-label={label ? `${rating.toFixed(1)} out of 5 stars` : undefined}>
      <svg className="stars-svg" viewBox="0 0 3572.36 512" aria-hidden="true" focusable="false">
        {icons.map((icon, index) => (
          <use key={index} href={`#icon-${icon}`} x={STAR_OFFSETS[index]} y="0" width="576" height="512" />
        ))}
      </svg>
    </span>
  );
});

export default Stars;
