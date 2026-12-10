import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <section className="page page--narrow empty">
      <h1 className="display">Not on the rail</h1>
      <p>We could not find that page. It may have moved, or the link may be wrong.</p>
      <Link className="btn btn--primary" to="/shop">Browse the shop</Link>
    </section>
  );
}
