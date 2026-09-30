import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { PRODUCTS } from './data.js';

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const [lines, setLines] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('brew:cart') ?? '{}');
    } catch {
      return {};
    }
  });
  useEffect(() => localStorage.setItem('brew:cart', JSON.stringify(lines)), [lines]);
  const value = useMemo(() => {
    const items = Object.entries(lines)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ product: PRODUCTS.find((p) => p.id === id), qty }))
      .filter((l) => l.product);
    return {
      items,
      count: items.reduce((n, l) => n + l.qty, 0),
      total: items.reduce((n, l) => n + l.qty * l.product.price, 0),
      add: (id) => setLines((c) => ({ ...c, [id]: (c[id] ?? 0) + 1 })),
      remove: (id) => setLines((c) => ({ ...c, [id]: Math.max(0, (c[id] ?? 0) - 1) })),
      clear: () => setLines({}),
    };
  }, [lines]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);
