import { Link } from '../lib/router.jsx';

export default function NotFound() {
  return (
    <div className="not-found" data-testid="not-found">
      <div className="not-found-inner">
        <p className="eyebrow">404 · Missing from the shelf</p>
        <h1>This page slipped through the kiln.</h1>
        <p>
          It may have been a one-off piece, or the link has drifted. The studio is still open, and the shelves are
          full of quieter things.
        </p>
        <div className="not-found-actions">
          <Link className="btn btn-clay" to="/">
            Back home
          </Link>
          <Link className="btn btn-ghost" to="/shop">
            Shop the collection
          </Link>
        </div>
        <div className="not-found-mark" aria-hidden="true">
          <svg viewBox="0 0 220 160" width="220" height="160" role="presentation">
            <path d="M78 20c18 12 26 26 26 44 0 22-16 34-38 48-16 10-24 20-24 34h100" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <ellipse cx="120" cy="146" rx="70" ry="7" fill="currentColor" opacity="0.12" />
            <path d="M150 48c10 14 16 25 16 38 0 14-8 24-18 24s-18-10-18-24c0-13 6-24 20-38Z" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </div>
      </div>
    </div>
  );
}
