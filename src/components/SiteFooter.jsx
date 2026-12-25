import { Link } from '../lib/router.jsx';

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="footer-brand">
          <p className="footer-eyebrow">Terra &amp; Kiln</p>
          <p>Hand-thrown stoneware and small sculpture from a coastal studio. Made slowly, in batches, by two pairs of hands.</p>
          <p className="footer-muted">Kiln House · Mendocino Coast, CA</p>
        </div>
        <div>
          <h3>Shop</h3>
          <ul>
            <li>
              <Link to="/shop?category=vases">Vases</Link>
            </li>
            <li>
              <Link to="/shop?category=tableware">Tableware</Link>
            </li>
            <li>
              <Link to="/shop?category=planters">Planters</Link>
            </li>
            <li>
              <Link to="/shop?category=sculptural">Sculptural</Link>
            </li>
          </ul>
        </div>
        <div>
          <h3>Studio</h3>
          <ul>
            <li>Visits by appointment</li>
            <li>Thu–Sat, 10am–4pm</li>
            <li>Wholesale enquiries</li>
            <li>Clay &amp; glaze notes</li>
          </ul>
        </div>
        <div>
          <h3>Care</h3>
          <ul>
            <li>Shipping &amp; returns</li>
            <li>Care guide</li>
            <li>Repairs</li>
            <li>Contact the studio</li>
          </ul>
        </div>
      </div>
      <div className="footer-legal">
        <span>© {new Date().getFullYear()} Terra &amp; Kiln Studio</span>
        <span>Made in small batches · Shipped in recycled paper</span>
      </div>
    </footer>
  );
}
