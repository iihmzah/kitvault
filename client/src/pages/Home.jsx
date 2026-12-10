import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { http } from '../api/http.js';
import ProductCard from '../components/ProductCard.jsx';

function useProducts(query) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    let live = true;
    http
      .get(`/api/products?${query}`)
      .then((d) => live && setItems(d.items))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [query]);
  return items;
}

function Rail({ title, intro, items, moreTo, moreLabel }) {
  return (
    <section className="rail-section">
      <div className="rail-section__head">
        <div>
          <h2 className="h2">{title}</h2>
          <p className="muted">{intro}</p>
        </div>
        <Link to={moreTo} className="btn">{moreLabel}</Link>
      </div>
      {items === null ? (
        <p className="loading">Loading kits…</p>
      ) : (
        <div className="grid">
          {items.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
    </section>
  );
}

export default function Home() {
  // The rail alternates this season's shirts with vintage ones, so the tags tell the story.
  const heroNew = useProducts('era=current&category=jersey&limit=4');
  const heroOld = useProducts('era=vintage&category=jersey&sort=price_desc&limit=3');
  const hero = heroNew && heroOld ? heroNew.flatMap((p, i) => (heroOld[i] ? [p, heroOld[i]] : [p])) : null;
  const current = useProducts('era=current&category=jersey&limit=8');
  const vintage = useProducts('era=vintage&limit=8');

  return (
    <>
      <section className="hero">
        <div className="hero__inner">
          <div className="hero__copy">
            <h1 className="display hero__title">Every shirt has a season.</h1>
            <p className="hero__lede">
              This season&apos;s kits and vintage pieces back to 1997, for football and basketball fans. Vintage
              shirts are one-offs: when a size is gone, it is gone.
            </p>
            <div className="hero__actions">
              <Link to="/shop?era=current" className="btn btn--primary">Shop current kits</Link>
              <Link to="/shop?era=vintage" className="btn hero__btn-ghost">Open the vintage vault</Link>
            </div>
          </div>
          <div className="kit-rail" aria-hidden="true">
            <div className="kit-rail__bar" />
            <ul className="kit-rail__shirts">
              {(hero || []).map((p) => (
                <li key={p.id} className="kit-rail__shirt">
                  <span className="kit-rail__hook" />
                  <img src={p.imagePath} alt="" width="160" height="160" />
                  <span className="kit-rail__tag">{p.season}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <div className="page">
        <Rail
          title="Current season"
          intro="2026/27 home shirts and this year's away kits."
          items={current}
          moreTo="/shop?era=current"
          moreLabel="All current kits"
        />
        <Rail
          title="Vintage vault"
          intro="Graded originals from 1997 to 2017, mostly one or two of each size."
          items={vintage}
          moreTo="/shop?era=vintage"
          moreLabel="All vintage pieces"
        />
        <section className="sport-tiles" aria-label="Shop by sport">
          <Link to="/shop?sport=football" className="sport-tile sport-tile--football">
            <span className="h2">Football</span>
            <span>Club shirts, shorts, socks, scarves and match balls</span>
          </Link>
          <Link to="/shop?sport=basketball" className="sport-tile sport-tile--basketball">
            <span className="h2">Basketball</span>
            <span>Icon and Association jerseys, shorts and size 7 balls</span>
          </Link>
        </section>
      </div>
    </>
  );
}
