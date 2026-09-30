import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CartProvider } from './cart.jsx';
import { Header, TabBar } from './components.jsx';
import { Cart, Home, Menu } from './pages.jsx';
import { usePath } from './router.jsx';
import './style.css';

function App() {
  const path = usePath();
  const Page = { '/': Home, '/menu': Menu, '/cart': Cart }[path] ?? Home;
  return (
    <CartProvider>
      <Header />
      <Page />
      <TabBar path={path} />
    </CartProvider>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
