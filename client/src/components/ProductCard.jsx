import { Link } from 'react-router-dom';
import { jod } from '../utils/format.js';

/** A product on its hanger, with the price on a ticket stub. */
export default function ProductCard({ product }) {
  const { slug, name, club, season, era, imagePath, price, inStock } = product;
  return (
    <article className={`card${inStock ? '' : ' card--soldout'}`}>
      <Link to={`/product/${slug}`} className="card__link">
        <div className="card__hanger" aria-hidden="true" />
        <div className="card__image">
          {imagePath ? <img src={imagePath} alt="" loading="lazy" width="400" height="400" /> : null}
          {era === 'vintage' && <span className="stamp">Vintage</span>}
        </div>
        <div className="card__body">
          <p className="card__club">{club || 'KitVault'}</p>
          <h3 className="card__name">{name}</h3>
        </div>
        <div className="card__stub">
          <span className="card__season">{season}</span>
          <span className="card__price">{inStock ? jod(price) : 'Sold out'}</span>
        </div>
      </Link>
    </article>
  );
}
