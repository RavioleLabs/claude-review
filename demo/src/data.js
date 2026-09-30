export const PRODUCTS = [
  { id: 'flat-white', name: 'Flat white', category: 'Coffee', price: 3.8, note: 'Double ristretto, silky milk', pick: true },
  { id: 'filter', name: 'Filter of the day', category: 'Coffee', price: 3.2, note: 'Ethiopia Guji, washed' },
  { id: 'cortado', name: 'Cortado', category: 'Coffee', price: 3.4, note: 'Equal parts espresso and milk' },
  { id: 'iced-latte', name: 'Iced oat latte', category: 'Coffee', price: 4.5, note: 'Oat milk, cold brew concentrate', pick: true },
  { id: 'sencha', name: 'Sencha', category: 'Tea', price: 3.0, note: 'Japanese green tea, 70 °C' },
  { id: 'chai', name: 'Masala chai', category: 'Tea', price: 3.9, note: 'House spice blend, whole milk' },
  { id: 'cinnamon-bun', name: 'Cinnamon bun', category: 'Pastries', price: 3.5, note: 'Baked this morning', pick: true },
  { id: 'croissant', name: 'Butter croissant', category: 'Pastries', price: 2.6, note: 'Laminated in house' },
];

export const CATEGORIES = ['Coffee', 'Tea', 'Pastries'];

export const euro = (n) => `€${n.toFixed(2)}`;
