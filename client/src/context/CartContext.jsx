import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { http } from '../api/http.js';
import { useAuth } from './AuthContext.jsx';

const CartContext = createContext(null);
const EMPTY = { items: [], subtotal: '0.000' };

/** The server-side cart (prices always come from the server). */
export function CartProvider({ children }) {
  const { user } = useAuth();
  const [cart, setCart] = useState(EMPTY);

  const refreshCart = useCallback(async () => {
    if (!user) return setCart(EMPTY);
    try {
      setCart(await http.get('/api/cart'));
    } catch {
      setCart(EMPTY);
    }
    return undefined;
  }, [user]);

  useEffect(() => {
    refreshCart();
  }, [refreshCart]);

  const count = cart.items.reduce((n, i) => n + i.quantity, 0);
  const value = useMemo(() => ({ cart, setCart, count, refreshCart }), [cart, count, refreshCart]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  return useContext(CartContext);
}
