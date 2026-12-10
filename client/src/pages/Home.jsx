// Foundation placeholder (Task 10); the full storefront home arrives in Task 11.
import { Link } from 'react-router-dom';

export default function Home() {
  return (
    <section className="page">
      <h1 className="display">Every shirt has a season.</h1>
      <p className="lede">Current kits and vintage pieces for football and basketball fans.</p>
      <Link className="btn btn--primary" to="/shop">Browse the shop</Link>
    </section>
  );
}
