import {
  Eye, Brush, PenTool, Droplets, Flame, Hand, Heart, Zap, Syringe, Footprints,
  Gem, Flower2, Smile, Sun, Leaf, Scissors, Sparkles, Bath, Waves, Palette,
  Coffee, Utensils, Pizza, Cake, Wine, Car, Wrench, ShoppingBag, Package, Tag,
  Snowflake, Shirt, Gift, Layers,
} from 'lucide-react';

// First matching rule wins. `grad` strings are written out in full so Tailwind can see them.
const RULES = [
  // ---- lashes / brows / tattoo ----
  [/eyelash|lash|cat eye|doll eye|volume|whispy|hybrid|classic|mega/i, Eye, 'from-fuchsia-500 to-pink-600'],
  [/brow|microblad|eyeliner|lip|tattoo|semi permanent|pmu/i, PenTool, 'from-rose-500 to-red-600'],
  // ---- skin ----
  [/laser|hifu|ultera|fractional|radio|rf\b|ipl/i, Zap, 'from-amber-500 to-orange-600'],
  [/peel|glycolic|acne|whitening|bleach|brighten|anti.?aging|oxygen|mask|facial/i, Sparkles, 'from-cyan-500 to-blue-600'],
  [/inject|botox|filler|thread|drip|iv\b|vitamin|glutha/i, Syringe, 'from-indigo-500 to-violet-600'],
  // ---- body ----
  [/massage|ventosa|hilot|bodywork|shiatsu/i, Hand, 'from-emerald-500 to-teal-600'],
  [/scrub|body wrap|polish|exfol/i, Waves, 'from-teal-500 to-cyan-600'],
  [/foot|pedicure|feet/i, Footprints, 'from-lime-500 to-green-600'],
  [/hand|manicure|nail/i, Palette, 'from-pink-500 to-fuchsia-600'],
  [/hair|cut|rebond|color|keratin|perm|barber/i, Scissors, 'from-violet-500 to-purple-600'],
  [/wax|thread|shave|hair removal/i, Flame, 'from-orange-500 to-red-500'],
  [/sauna|steam|bath|jacuzzi|spa pack/i, Bath, 'from-sky-500 to-blue-600'],
  [/aroma|essential|oil|candle|diffuser|herbal|leaf/i, Leaf, 'from-green-500 to-emerald-600'],
  [/soap|lotion|cream|serum|toner|cleanser|moistur|sunscreen|spf|shampoo|conditioner/i, Droplets, 'from-sky-500 to-cyan-600'],
  [/perfume|cologne|scent|fragrance/i, Flower2, 'from-purple-500 to-fuchsia-600'],
  [/sun|tan/i, Sun, 'from-yellow-500 to-amber-600'],
  [/ice|cold|cryo/i, Snowflake, 'from-sky-400 to-blue-500'],
  [/smile|teeth|whiten.*teeth|dental/i, Smile, 'from-teal-500 to-emerald-600'],
  [/jewel|ring|gold|diamond/i, Gem, 'from-yellow-500 to-orange-500'],
  [/gift|voucher|promo|package|bundle/i, Gift, 'from-pink-500 to-rose-600'],
  // ---- food & drink ----
  [/coffee|latte|espresso|tea|milk tea|frappe/i, Coffee, 'from-amber-700 to-orange-800'],
  [/pizza|burger|fries|sandwich|pasta/i, Pizza, 'from-orange-500 to-red-600'],
  [/cake|dessert|pastry|bread|donut/i, Cake, 'from-pink-400 to-rose-500'],
  [/wine|beer|cocktail|drink|juice|shake/i, Wine, 'from-red-600 to-rose-700'],
  [/rice|meal|menu|panganan|lunch|dinner|snack|silog|adobo|sinigang/i, Utensils, 'from-orange-500 to-amber-600'],
  // ---- auto ----
  [/car|wash|auto|detail|wax car|engine|tire|vehicle/i, Car, 'from-slate-500 to-slate-700'],
  [/repair|service fee|install|tool/i, Wrench, 'from-slate-500 to-zinc-600'],
  // ---- retail ----
  [/shirt|dress|apparel|cloth|bag|wear/i, Shirt, 'from-blue-500 to-indigo-600'],
  [/heart|love|care/i, Heart, 'from-rose-500 to-pink-600'],
  [/brush|makeup|cosmetic|powder|blush|lipstick|foundation/i, Brush, 'from-pink-500 to-rose-600'],
];

const FALLBACK_SERVICE = [Sparkles, 'from-cyan-500 to-blue-600'];
const FALLBACK_PRODUCT = [Package, 'from-slate-500 to-slate-700'];

/** Icon + gradient for an item (searches the item name first, then its category). */
export function visualFor(name = '', category = '', itemType = 'SERVICE') {
  for (const text of [name, category]) {
    for (const [re, Icon, grad] of RULES) {
      if (re.test(text)) return { Icon, grad };
    }
  }
  const [Icon, grad] = itemType === 'VSS' ? FALLBACK_SERVICE : FALLBACK_PRODUCT;
  return { Icon, grad };
}

/** Icon for a category header / pill. */
export function categoryVisual(category = '') {
  for (const [re, Icon, grad] of RULES) if (re.test(category)) return { Icon, grad };
  return { Icon: Layers, grad: 'from-cyan-500 to-blue-600' };
}

export { Tag, ShoppingBag, Scissors, Heart };