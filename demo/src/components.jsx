import { useCart } from './cart.jsx';
import { euro } from './data.js';
import { Link } from './router.jsx';

export function Header() {
  const { count } = useCart();
  return (
    <header className="header">
      <Link to="/" className="logo" aria-label="Brew, home">
        brew<span>.</span>
      </Link>
      <Link to="/cart" className="cart-pill" aria-label={`Cart, ${count} items`}>
        Cart · {count}
      </Link>
    </header>
  );
}

export function TabBar({ path }) {
  const tabs = [
    { to: '/', label: 'Home' },
    { to: '/menu', label: 'Menu' },
    { to: '/cart', label: 'Cart' },
  ];
  return (
    <nav className="tabbar" aria-label="Main">
      {tabs.map((t) => (
        <Link key={t.to} to={t.to} className={path === t.to ? 'active' : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function ProductCard({ product }) {
  const { add } = useCart();
  return (
    <article className="product">
      <div className="product-text">
        <h3>{product.name}</h3>
        <p>{product.note}</p>
      </div>
      <div className="product-buy">
        <span className="price">{euro(product.price)}</span>
        <button type="button" className="add" onClick={() => add(product.id)} aria-label={`Add ${product.name}`}>
          Add
        </button>
      </div>
    </article>
  );
}

export function PickCard({ product }) {
  const { add } = useCart();
  return (
    <article className="pick">
      <div className="pick-art" aria-hidden="true" />
      <h3>{product.name}</h3>
      <span className="price">{euro(product.price)}</span>
      <button type="button" className="add" onClick={() => add(product.id)} aria-label={`Add ${product.name}`}>
        Add
      </button>
    </article>
  );
}
