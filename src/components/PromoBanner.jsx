import { useEffect, useState } from 'react';
import { useConfig } from '../context/StoreContext.jsx';

const DEFAULT_PROMO_TEXT = 'Free studio shipping over $75 · Use code TERRA10 for 10% off your first order';

export default function PromoBanner() {
  const { config, promoDismissed, dismissPromo } = useConfig();
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let frame = 0;

    const waitFrames = (remaining) => {
      if (cancelled) return;
      if (remaining <= 0) {
        setRevealed(true);
        return;
      }
      frame = requestAnimationFrame(() => waitFrames(remaining - 1));
    };

    const reveal = () => waitFrames(45);

    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
      document.fonts.ready.then(reveal).catch(reveal);
    } else {
      reveal();
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, []);

  if (promoDismissed || !revealed) return null;

  return (
    <div className="promo-banner" data-testid="promo-banner">
      <span className="promo-text">{config?.promo?.text || DEFAULT_PROMO_TEXT}</span>
      <button type="button" className="promo-dismiss" data-testid="promo-dismiss" onClick={dismissPromo}>
        Dismiss
      </button>
    </div>
  );
}
