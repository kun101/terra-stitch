import Icon from './Icon.jsx';

export default function Stars({ rating, label = true }) {
  const rounded = Math.round(rating * 2) / 2;
  const icons = [];
  for (let index = 1; index <= 5; index += 1) {
    if (rounded >= index) icons.push('star');
    else if (rounded >= index - 0.5) icons.push('star-half-stroke');
    else icons.push('star-regular');
  }
  return (
    <span className="stars" aria-label={label ? `${rating.toFixed(1)} out of 5 stars` : undefined}>
      {icons.map((icon, index) => (
        <Icon key={index} name={icon} />
      ))}
    </span>
  );
}
