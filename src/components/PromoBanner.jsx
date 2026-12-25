import { useConfig, usePromo } from '../context/StoreContext.jsx';

const DEFAULT_PROMO_TEXT = 'Free studio shipping over $75 · Use code TERRA10 for 10% off your first order';

export default function PromoBanner() {
  const { config } = useConfig();
  const { promoDismissed, dismissPromo } = usePromo();

  if (promoDismissed) return null;

  return (
    <div className="promo-banner" data-testid="promo-banner">
      <span className="promo-text">{config?.promo?.text || DEFAULT_PROMO_TEXT}</span>
      <button type="button" className="promo-dismiss" data-testid="promo-dismiss" onClick={dismissPromo}>
        Dismiss
      </button>
    </div>
  );
}
