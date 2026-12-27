import { useState } from 'react';
import { useCart } from './cart.jsx';
import { PickCard, ProductCard } from './components.jsx';
import { CATEGORIES, PRODUCTS, euro } from './data.js';
import { Link, navigate } from './router.jsx';

export function Home() {
  return (
    <main className="page">
      <section className="hero">
        <p className="kicker">Open until 6 pm</p>
        <h1>Good coffee, no queue.</h1>
        <p className="lead">Order from your phone and pick it up at the counter when it's ready, usually in under five minutes.</p>
        <Link to="/menu" className="cta">
          Order ahead
        </Link>
      </section>
      <h2 className="section-title">Today's picks</h2>
      <div className="picks">
        {PRODUCTS.filter((p) => p.pick).map((p) => (
          <PickCard key={p.id} product={p} />
        ))}
      </div>
      <section className="visit">
        <h2 className="section-title">Visit us</h2>
        <p>12 Canal Street · Mon to Sat 7:30 to 18:00 · Sun 9:00 to 15:00</p>
      </section>
    </main>
  );
}

export function Menu() {
  const [category, setCategory] = useState('Coffee');
  return (
    <main className="page">
      <h1>Menu</h1>
      <div className="chips" role="tablist" aria-label="Categories">
        {CATEGORIES.map((c) => (
          <button key={c} type="button" role="tab" aria-selected={c === category} className="chip" onClick={() => setCategory(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="products">
        {PRODUCTS.filter((p) => p.category === category).map((p) => (
          <ProductCard key={p.id} product={p} />
        ))}
      </div>
    </main>
  );
}

export function Cart() {
  const { items, total, add, remove, clear } = useCart();
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <main className="page empty" data-review-screen="thanks">
        <h1>Thanks!</h1>
        <p className="lead">We'll call your name at the counter.</p>
        <button type="button" className="cta" onClick={() => { setDone(false); navigate('/'); }}>
          Back home
        </button>
      </main>
    );
  }
  if (!items.length) {
    return (
      <main className="page empty">
        <h1>Your cart is empty</h1>
        <p className="lead">Pick something warm.</p>
        <Link to="/menu" className="cta">
          See the menu
        </Link>
      </main>
    );
  }
  return (
    <main className="page">
      <h1>Your order</h1>
      <ul className="lines">
        {items.map(({ product, qty }) => (
          <li key={product.id}>
            <span className="line-name">{product.name}</span>
            <span className="stepper">
              <button type="button" onClick={() => remove(product.id)} aria-label={`One less ${product.name}`}>−</button>
              <span>{qty}</span>
              <button type="button" onClick={() => add(product.id)} aria-label={`One more ${product.name}`}>+</button>
            </span>
            <span className="price">{euro(qty * product.price)}</span>
          </li>
        ))}
      </ul>
      <p className="total">
        Total <strong>{euro(total)}</strong>
      </p>
      <button type="button" className="cta" onClick={() => { clear(); setDone(true); }}>
        Pay at the counter
      </button>
    </main>
  );
}
