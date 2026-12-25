import { useState } from 'react';
import { Link } from '../lib/router.jsx';
import Icon from '../components/Icon.jsx';
import ResponsiveImage from '../components/ResponsiveImage.jsx';
import { useCart } from '../context/StoreContext.jsx';
import { formatPrice } from '../lib/api.js';
import '../styles/cart.css';

export default function Cart() {
  const { cart, cartSubtotal, updateQuantity, removeItem, clearCart } = useCart();
  const [promoInput, setPromoInput] = useState('');
  const [promoState, setPromoState] = useState('idle');
  const [promoMessage, setPromoMessage] = useState('');
  const [checkoutState, setCheckoutState] = useState('idle');
  const [orderNumber, setOrderNumber] = useState('');

  const discount = promoState === 'applied' ? Math.round(cartSubtotal * 10) / 100 : 0;
  const shipping = cart.length === 0 || cartSubtotal >= 75 ? 0 : 8;
  const total = Math.max(0, cartSubtotal - discount + shipping);

  const applyPromo = (event) => {
    event.preventDefault();
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromoState('invalid');
      setPromoMessage('Enter a code to apply a discount.');
      return;
    }
    if (code === 'TERRA10') {
      setPromoState('applied');
      setPromoMessage('TERRA10 applied — 10% off your first order.');
    } else {
      setPromoState('invalid');
      setPromoMessage(`“${code}” is not a current studio code.`);
    }
  };

  const checkout = () => {
    if (cart.length === 0 || checkoutState === 'processing') return;
    setCheckoutState('processing');

    const payload = {
      items: cart.map((item) => ({
        slug: item.slug,
        size: item.size,
        quantity: item.quantity,
        price: item.price,
      })),
      subtotal: cartSubtotal,
      discount,
      shipping,
      total,
      promoCode: promoState === 'applied' ? 'TERRA10' : null,
    };

    if (window.__tkAnalytics) {
      window.__tkAnalytics.track('purchase', payload);
    } else {
      fetch('/api/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'purchase', payload, path: '/cart' }),
        keepalive: true,
      }).catch(() => {});
    }

    const nextOrder = `TK-${Date.now().toString(36).toUpperCase().slice(-5)}`;
    setOrderNumber(nextOrder);
    setCheckoutState('done');
    setPromoState('idle');
    setPromoMessage('');
    clearCart();
  };

  return (
    <div className="cart-page">
      <div className="container">
        <div className="page-heading">
          <p className="eyebrow">Your basket</p>
          <h1>{cart.length === 0 ? 'The basket is empty' : 'Almost ready for the kiln shelf'}</h1>
          <p className="muted">
            Pieces are held for 30 minutes while you finish checkout. Every order is packed by the studio in
            recycled paper and wood wool.
          </p>
        </div>

        {cart.length === 0 ? (
          <div className="cart-empty" data-testid="cart-empty">
            <div>
              <h2>Nothing gathered yet</h2>
              <p>Start with a vase, a bowl, or the terracotta vessel everyone keeps asking about.</p>
              <Link className="btn btn-clay" to="/shop">
                Browse the collection
              </Link>
            </div>
            {checkoutState === 'done' ? (
              <div className="order-confirmation" data-testid="checkout-confirmation">
                <p className="eyebrow">Order {orderNumber}</p>
                <h3>Thank you — the studio has your order.</h3>
                <p>A confirmation has been sent and wrapping begins tomorrow morning.</p>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="cart-layout">
            <div className="cart-lines">
              {cart.map((item) => (
                <article className="cart-line" data-testid="cart-item" data-slug={item.slug} key={item.id}>
                  <div className="cart-line-media">
                    <ResponsiveImage
                      src={item.image}
                      alt={item.name}
                      width={1400}
                      height={1400}
                      sizes="104px"
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                  <div className="cart-line-info">
                    <Link to={`/product/${item.slug}`} className="cart-line-title">
                      {item.name}
                    </Link>
                    <p className="muted">Size {item.size} · {formatPrice(item.price)} each</p>
                    <div className="cart-line-actions">
                      <label>
                        Qty
                        <input
                          type="number"
                          min="1"
                          max="99"
                          data-testid="cart-quantity"
                          value={item.quantity}
                          onChange={(event) => updateQuantity(item.id, event.target.value)}
                        />
                      </label>
                      <button type="button" className="link-button" data-testid="cart-remove" onClick={() => removeItem(item.id)}>
                        Remove
                      </button>
                    </div>
                  </div>
                  <p className="cart-line-total">{formatPrice(item.price * item.quantity)}</p>
                </article>
              ))}
              <Link className="text-link cart-continue" to="/shop">
                <Icon name="arrow-left" /> Continue shopping
              </Link>
            </div>

            <aside className="cart-summary">
              <h2>Order summary</h2>
              <form className="promo-form" onSubmit={applyPromo}>
                <label htmlFor="promo-code">Promo code</label>
                <div className="promo-row">
                  <input
                    id="promo-code"
                    data-testid="promo-input"
                    type="text"
                    placeholder="Try TERRA10"
                    value={promoInput}
                    onChange={(event) => {
                      setPromoInput(event.target.value);
                      if (promoState === 'invalid') {
                        setPromoState('idle');
                        setPromoMessage('');
                      }
                    }}
                  />
                  <button type="submit" className="btn btn-outline" data-testid="promo-apply">
                    Apply
                  </button>
                </div>
                <p
                  className={promoState === 'invalid' ? 'promo-message error' : 'promo-message'}
                  data-testid="promo-message"
                  role="status"
                >
                  {promoMessage || 'First order? TERRA10 takes 10% off.'}
                </p>
              </form>

              <dl className="summary-list">
                <div>
                  <dt>Subtotal</dt>
                  <dd>{formatPrice(cartSubtotal)}</dd>
                </div>
                {discount > 0 ? (
                  <div className="discount-row">
                    <dt>TERRA10 discount</dt>
                    <dd>−{formatPrice(discount)}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>Shipping</dt>
                  <dd>{shipping === 0 ? 'Free' : formatPrice(shipping)}</dd>
                </div>
                <div className="total-row">
                  <dt>Total</dt>
                  <dd data-testid="cart-total">{formatPrice(total)}</dd>
                </div>
              </dl>

              <button type="button" className="btn btn-clay checkout-button" data-testid="checkout-button" onClick={checkout}>
                {checkoutState === 'processing' ? 'Placing order…' : 'Continue to checkout'}
              </button>
              <p className="muted small">
                Free studio shipping over $75 · Returns accepted within 30 days on unused pieces.
              </p>

              {checkoutState === 'done' ? (
                <div className="order-confirmation" data-testid="checkout-confirmation">
                  <p className="eyebrow">Order {orderNumber}</p>
                  <h3>Thank you — the studio has your order.</h3>
                  <p>A confirmation has been sent and wrapping begins tomorrow morning.</p>
                </div>
              ) : null}
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
