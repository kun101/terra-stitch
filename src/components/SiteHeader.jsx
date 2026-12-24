import { Link, NavLink } from 'react-router-dom';
import { useStore } from '../context/StoreContext.jsx';
import Icon from './Icon.jsx';

export default function SiteHeader() {
  const { cartCount } = useStore();

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link to="/" className="brand" aria-label="Terra and Kiln home">
          <span className="brand-mark" aria-hidden="true">
            <img src="/images/logo.png" alt="" width="42" height="42" />
          </span>
          <span className="brand-type">
            <strong>Terra &amp; Kiln</strong>
            <small>stoneware studio</small>
          </span>
        </Link>

        <nav className="main-nav" aria-label="Primary">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
            Home
          </NavLink>
          <NavLink to="/shop" className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}>
            Shop
          </NavLink>
          <a className="nav-link" href="/#testimonials">
            Kind words
          </a>
          <a className="nav-link" href="/#newsletter">
            Studio notes
          </a>
        </nav>

        <div className="header-actions">
          <Link to="/cart" className="cart-link" data-testid="cart-link" aria-label={`Cart, ${cartCount} items`}>
            <Icon name="bag-shopping" />
            <span>Basket</span>
            <span className="cart-count" data-testid="cart-count">
              {cartCount}
            </span>
          </Link>
        </div>
      </div>
    </header>
  );
}
