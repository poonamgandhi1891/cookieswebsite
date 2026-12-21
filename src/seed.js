// Default catalog used the first time the app starts with an empty database.
// Everything here is editable / deletable from the admin panel.

export const CATEGORIES = [
  { id: 'cakes', label: 'Cakes', emoji: '🎂' },
  { id: 'cookies', label: 'Cookies', emoji: '🍪' },
  { id: 'cupcakes', label: 'Cupcakes', emoji: '🧁' },
  { id: 'brownies', label: 'Brownies', emoji: '🍫' },
  { id: 'hampers', label: 'Hampers', emoji: '🎁' },
];

const p = (name, category, price, mrp, unit, emoji, stock, description, extra = {}) => ({
  name,
  category,
  price,
  mrp,
  unit,
  emoji,
  stock,
  description,
  featured: false,
  veg: true,
  imageUrl: '',
  ...extra,
});

export function seedProducts() {
  return [
    p('Chocolate Truffle Cake', 'cakes', 549, 649, '500 g', '🎂', 24,
      'Rich Belgian chocolate sponge layered with silky dark chocolate truffle ganache and finished with chocolate shavings. Moist, deeply chocolatey and perfect for celebrations.', { featured: true }),
    p('Red Velvet Cream Cake', 'cakes', 649, 749, '500 g', '🍰', 18,
      'Classic red velvet sponge with a hint of cocoa, filled and frosted with fresh cream cheese frosting. Soft crumb with a tangy-sweet finish.', { featured: true }),
    p('Butterscotch Crunch Cake', 'cakes', 899, 999, '1 kg', '🎂', 12,
      'Golden butterscotch sponge with caramel drizzle, crunchy praline bits and whipped cream. A party favourite for big gatherings.'),
    p('Fresh Pineapple Cake', 'cakes', 449, 549, '500 g', '🍍', 20,
      'Featherlight vanilla sponge soaked in pineapple syrup with juicy pineapple chunks and fresh whipped cream.'),
    p('Blueberry Cheesecake', 'cakes', 499, 599, '450 g', '🫐', 10,
      'Baked New York style cheesecake on a buttery biscuit base, topped with glossy blueberry compote.'),
    p('Belgian Chocolate Pastry', 'cakes', 129, 149, '100 g', '🍫', 40,
      'Individual chocolate pastry slice with multilayer mousse and a dark chocolate glaze. Ready to eat, no cutting needed.'),
    p('Choco Chip Cookies', 'cookies', 149, 180, '200 g', '🍪', 60,
      'Crunchy-edged, soft-centred butter cookies loaded with milk chocolate chips. Baked fresh every morning.', { featured: true }),
    p('Double Chocolate Cookies', 'cookies', 179, 210, '180 g', '🍪', 45,
      'Intense cocoa cookie dough with dark and white chocolate chunks for a fudgy, brownie-like bite.'),
    p('Oatmeal Raisin Cookies', 'cookies', 139, 165, '200 g', '🥠', 38,
      'Wholesome rolled oats, chewy raisins and a whisper of cinnamon. Lightly sweet and fibre rich.'),
    p('Butter Cashew Cookies', 'cookies', 199, 230, '250 g', '🥜', 32,
      'Melt-in-the-mouth shortbread style cookies made with pure butter and roasted cashew pieces.'),
    p('Red Velvet Crinkle Cookies', 'cookies', 169, 199, '6 pcs', '🍪', 30,
      'Fudgy red velvet cookies rolled in icing sugar for that classic crackled crinkle top.'),
    p('Vanilla Cupcakes', 'cupcakes', 299, 349, '6 pcs', '🧁', 22,
      'Six fluffy vanilla cupcakes topped with swirls of vanilla buttercream and rainbow sprinkles.'),
    p('Red Velvet Cupcakes', 'cupcakes', 349, 399, '6 pcs', '🧁', 16,
      'Red velvet cupcakes with cream cheese frosting and red velvet crumble on top.'),
    p('Fudgy Brownie Box', 'brownies', 249, 299, '4 pcs', '🍫', 28,
      'Dense, gooey centre brownies with a crackly top, made with 55% dark chocolate and real butter.', { featured: true }),
    p('Walnut Brownie', 'brownies', 149, 179, '2 pcs', '🍩', 34,
      'Classic chocolate brownie studded with roasted California walnuts. Perfect with cold milk.'),
    p('Cookie Lovers Hamper', 'hampers', 799, 899, '4 x 200 g', '🎁', 9,
      'A gift-ready box with four of our best selling cookies: choco chip, double chocolate, oatmeal raisin and butter cashew.'),
    p('Cake + Cookies Combo', 'hampers', 1099, 1299, '500 g cake + 200 g cookies', '🎀', 8,
      'Half kg chocolate truffle cake paired with a box of choco chip cookies in a ribbon-tied celebration box.'),
  ];
}
