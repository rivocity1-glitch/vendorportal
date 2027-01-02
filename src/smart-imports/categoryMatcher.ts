import { ParsedProduct, CategoryMatch } from './types';

/**
 * Product-name keyword classification aligned with active leaf categories in
 * public.product_categories. Do not emit parent/deprecated labels here:
 * unresolved products remain "Other" with zero confidence and are sent to the
 * database leaf-category resolver / manual review.
 */
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  'Hair Care': ['shampoo', 'hair oil', 'conditioner', 'hair serum', 'hair color', 'hair wax'],
  'Skin Care': ['face wash', 'facewash', 'facial cleanser', 'skin cream', 'moisturizer', 'sunscreen', 'face scrub', 'toner', 'serum'],
  'Oral Care': ['toothpaste', 'toothbrush', 'mouthwash', 'dental floss'],
  'Bath & Body Care': ['hand wash', 'handwash', 'hand soap', 'body soap', 'bathing bar', 'bath soap', 'beauty bar', 'soap', 'body wash', 'body lotion', 'hand sanitizer'],
  'Deodorants & Fragrances': ['deodorant', 'perfume', 'body spray', 'fragrance'],
  'Makeup & Cosmetics': ['makeup', 'lipstick', 'foundation', 'mascara', 'nail polish', 'nail paint', 'kajal'],
  'Feminine Hygiene': ['sanitary pad', 'sanitary napkin', 'tampon', 'menstrual cup'],
  'Baby Bath & Skin Care': ['baby lotion', 'baby bath', 'baby massage oil'],
  'Baby Food & Formula': ['baby food', 'infant formula', 'baby cereal'],
  'Diapers & Wipes': ['diaper', 'diapers', 'baby wipes', 'baby wipe'],

  'Toilet & Bathroom Cleaners': ['toilet cleaner', 'bathroom cleaner', 'harpic', 'flushmatic', 'domex'],
  'Home & Surface Cleaners': ['floor cleaner', 'surface cleaner', 'phenyl', 'disinfectant', 'tiles cleaner', 'colin', 'jhadu', 'broom', 'mop', 'scrub'],
  'Laundry & Detergents': ['detergent', 'washing powder', 'fabric softener', 'laundry', 'stain remover', 'surf excel', 'rin'],
  'Dishwash & Kitchen Cleaners': ['dishwash', 'dish wash', 'dishwashing liquid', 'dishwash bar', 'dishwashing bar', 'vim', 'exo'],
  'Tissues & Paper Products': ['tissue', 'toilet roll', 'paper towel', 'napkin'],
  'Insect Repellents': ['mosquito', 'insect repellent', 'goodknight', 'good knight', 'all out', 'mortein'],
  'Air Fresheners': ['air freshener', 'room freshener', 'godrej aer'],
  'Bathroom Essentials': ['towel', 'bath mat', 'bathroom set'],

  'Atta, Flour & Sooji': ['atta', 'flour', 'maida', 'sooji', 'suji', 'besan', 'rava'],
  'Rice & Rice Products': ['rice', 'basmati', 'poha', 'murmura', 'puffed rice'],
  'Dals, Pulses & Beans': ['dal', 'pulses', 'lentils', 'rajma', 'chana', 'beans'],
  'Dry Fruits, Nuts & Seeds': ['almond', 'cashew', 'kaju', 'pistachio', 'pista', 'raisin', 'walnut', 'peanut', 'seeds'],
  'Edible Oils & Ghee': ['edible oil', 'cooking oil', 'sunflower oil', 'groundnut oil', 'mustard oil', 'soyabean oil', 'rice bran oil', 'olive oil'],
  'Spices & Masalas': ['spice', 'spices', 'masala', 'turmeric', 'mustard seeds', 'cumin', 'hing', 'chilli powder', 'haldi'],
  'Salt, Sugar & Sweeteners': ['sugar', 'salt', 'jaggery', 'jaggery powder', 'gur', 'sweetener'],
  'Pickles, Chutneys & Condiments': ['pickle', 'chutney', 'ketchup', 'sauce', 'vinegar', 'mayonnaise'],
  'Biscuits & Cookies': ['biscuit', 'cookie', 'parle g', 'britannia', 'rusk', 'cracker'],
  'Chips & Crisps': ['chips', 'crisps', 'wafers'],
  'Namkeen & Savoury Snacks': ['namkeen', 'bhujia', 'sev', 'mixture', 'farsan', 'chivda'],
  'Chocolates & Candies': ['chocolate', 'candy', 'toffee', 'confectionery'],
  'Indian Sweets': ['ladoo', 'barfi', 'sweet', 'halwa', 'pedha', 'gulab jamun', 'rasgulla', 'kaju katli'],
  'Instant Noodles & Pasta': ['pasta', 'noodles', 'noodle', 'vermicelli', 'maggi', 'chowmein', 'chow mein', 'hakka noodle', 'hakka noodles', 'hakka', 'hak ka noodle', 'hak ka noodles', 'ndl'],
  'Breakfast & Cereals': ['oats', 'cornflakes', 'muesli', 'cereal', 'granola'],
  'Ready-to-Cook Staples': ['ready to cook', 'ready to eat', 'breakfast mix', 'instant mix', 'instant soup', 'soup', 'tomato soup', 'manchow soup', 'munchow soup', 'manchow', 'munchow', 'hot and sour soup', 'masala oats', 'paneer chilli', 'chilli paneer'],
  'Milk & Milk Drinks': ['milk', 'taaza', 'toned milk', 'full cream', 'skimmed milk', 'flavoured milk'],
  'Curd & Yogurt': ['curd', 'dahi', 'yogurt', 'lassi', 'buttermilk'],
  'Paneer & Tofu': ['paneer', 'tofu'],
  'Butter & Ghee': ['butter', 'ghee', 'makhan'],
  'Cheese': ['cheese'],
  'Dairy': ['dairy product', 'condensed milk', 'whey', 'khoya', 'mawa'],
  'Bakery': ['bread', 'bun', 'pav', 'cake', 'pastry', 'croissant', 'muffin', 'toast', 'yeast'],

  // Energy drinks are deliberately separate from ordinary carbonated soft drinks.
  'Health & Energy Drinks': ['energy drink', 'sports drink', 'electrolyte drink', 'sting', 'monster', 'hell energy'],
  'Soft Drinks & Soda': ['soft drink', 'cold drink', 'cola', 'soda', 'carbonated', 'diet coke', 'pepsi', 'coca cola'],
  'Fruit Juices & Drinks': ['juice', 'fruit drink', 'pineapple drink', 'pineapple juice', 'mango drink', 'fruit nectar', 'nectar'],
  'Packaged Water': ['packaged water', 'mineral water', 'drinking water'],
  'Tea & Coffee': ['tea', 'tea powder', 'elaichi tea', 'elaichi', 'cardamom tea', 'coffee', 'instant coffee', 'green tea'],

  'Books & Educational Material': ['book', 'textbook', 'novel', 'workbook', 'primer', 'ankalipi'],
  'Stationery': ['paper', 'pen', 'marker', 'notebook', 'folder', 'stapler', 'ink', 'pencil', 'eraser', 'register', 'diary', 'calculator', 'envelope', 'ruler', 'sharpener', 'compass box', 'stamp pad', 'answer sheet'],
  'Office Supplies': ['office file', 'paper clip', 'punching', 'desk holder'],
  'School Essentials': ['school bag', 'school bottle', 'school supplies'],
  'Art & Craft Supplies': ['oil pastel', 'drawing brush', 'art brush', 'magic clay', 'fevicol', 'fevi col', 'glue', 'water colour', 'tempera colour', 'painting'],

  'Electronics': ['electronics', 'electrical appliance', 'battery', 'adapter', 'hdmi', 'wire', 'circuit', 'cpu', 'ram', 'ssd', 'hdd', 'plug', 'socket'],
  'Small Electrical Appliances': ['mixer grinder', 'blender', 'kettle', 'juicer', 'toaster', 'hair straightener'],
  'Large Home Appliances': ['refrigerator', 'washing machine', 'air conditioner', 'microwave oven'],
  'Lighting & Lamps': ['spot light', 'led bulb', 'lamp', 'light fitting'],
  'Smartphones': ['phone', 'mobile', 'smartphone', 'iphone'],
  'Mobile Cases & Protection': ['tempered glass', 'phone case', 'mobile cover', 'screen guard', 'back cover'],
  'Chargers, Cables & Power Banks': ['charger', 'charging cable', 'usb cable', 'power bank', 'type c cable'],
  'Audio & Speakers': ['earphone', 'headphone', 'speaker', 'bluetooth audio'],
  'Computers & Laptops': ['laptop', 'desktop computer', 'computer', 'keyboard', 'mouse', 'monitor'],

  'Clothing': ['shirt', 't shirt', 'tshirt', 'jeans', 'pants', 'pant', 'plazo', 'socks', 'jacket', 'clothing', 'trousers', 'saree', 'kurti', 'dress', 'suit', 'innerwear', 'belt', 'scarf', 'denim', 'apron'],
  'Footwear': ['shoes', 'sandal', 'slipper', 'chappal', 'footwear'],
  'Bags & Accessories': ['bag', 'backpack', 'handbag', 'travel bag', 'ladies bag'],

  'Food Storage & Containers': ['container', 'jar', 'dabba', 'storage box', 'lunch box', 'water bottle', 'oil bottle', 'dustbin', 'bucket', 'basket'],
  'Kitchen Tools & Utensils': ['utensil', 'spoon', 'plate', 'thali', 'tray', 'knife', 'tawa', 'kadhai', 'bowl', 'chopper', 'peeler', 'masher', 'strainer', 'jug', 'sipper', 'shaker', 'thermos'],
  'Cookware & Bakeware': ['cookware', 'bakeware', 'frying pan', 'pressure cooker', 'handi'],
  'Home Organization': ['home organization', 'clock', 'photo frame', 'key holder', 'hanger', 'rack', 'mat', 'planter', 'flower pot', 'curtain', 'pillow', 'bajot'],
  'Hardware & Tools': ['tool', 'screw', 'bolt', 'hammer', 'nail', 'drill', 'wrench', 'pipe', 'nut', 'plier', 'pincer', 'pvc', 'cement', 'paint', 'lock', 'hinge', 'bracket', 'adhesive', 'gas cylinder trolley', 'water hand pump'],
  'Pooja & Festival Items': ['pooja', 'dhoop', 'agarbatti', 'diya', 'aasan', 'gopal', 'incense'],
  'Toys & Action Figures': ['toy', 'doll', 'action figure', 'lego', 'teddy', 'toy car', 'toy truck'],
  'Board & Card Games': ['board game', 'playing cards', 'chess', 'carrom'],
  'Pet Food & Treats': ['dog food', 'cat food', 'pet food', 'kibble', 'pedigree', 'whiskas', 'pet treats'],
  'Pet Grooming & Care': ['pet shampoo', 'pet grooming', 'pet brush'],
  'Pet Toys & Accessories': ['pet toy', 'pet leash', 'pet collar', 'pet bed']
};

function normalizeText(text: string): string {
  if (!text) return '';
  return text.toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function levenshteinDistance(s1: string, s2: string): number {
  if (s1 === s2) return 0;
  if (!s1) return s2.length;
  if (!s2) return s1.length;

  const len1 = s1.length;
  const len2 = s2.length;
  const track = Array(len2 + 1).fill(null).map(() => Array(len1 + 1).fill(0));
  for (let i = 0; i <= len1; i++) track[0][i] = i;
  for (let j = 0; j <= len2; j++) track[j][0] = j;
  for (let j = 1; j <= len2; j++) {
    for (let i = 1; i <= len1; i++) {
      const indicator = s1[i - 1] === s2[j - 1] ? 0 : 1;
      track[j][i] = Math.min(track[j][i - 1] + 1, track[j - 1][i] + 1, track[j - 1][i - 1] + indicator);
    }
  }
  return track[len2][len1];
}

function calculateScore(normalizedName: string, keywords: string[]): number {
  if (!normalizedName) return 0;
  const nameTokens = normalizedName.split(' ');
  let bestScore = 0;
  for (const rawKeyword of keywords) {
    const keyword = normalizeText(rawKeyword);
    if (!keyword) continue;
    const keywordTokens = keyword.split(' ');
    const isPhrase = keywordTokens.length > 1;
    const exactPhrase = isPhrase
      ? (` ${normalizedName} `).includes(` ${keyword} `)
      : nameTokens.includes(keyword);
    if (exactPhrase) {
      const specificity = isPhrase ? 30 + keywordTokens.length * 8 : 24;
      bestScore = Math.max(bestScore, specificity);
      continue;
    }
    if (!isPhrase && keyword.length >= 6) {
      const fuzzyMatch = nameTokens.some(token => token.length >= 6 && levenshteinDistance(token, keyword) === 1);
      if (fuzzyMatch) bestScore = Math.max(bestScore, 18);
    }
  }
  return Math.min(bestScore, 100);
}

export function matchCategory(product: ParsedProduct): CategoryMatch {
  const fallbackMatch: CategoryMatch = { categoryName: 'Other', confidence: 0 };
  if (!product?.name) return fallbackMatch;

  try {
    const normalizedName = normalizeText(product.name);
    let bestCategory = 'Other';
    let maxScore = 0;
    for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
      const score = calculateScore(normalizedName, keywords);
      if (score > maxScore) {
        maxScore = score;
        bestCategory = category;
      }
    }
    if (maxScore < 15) return fallbackMatch;
    return { categoryName: bestCategory, confidence: maxScore };
  } catch {
    return fallbackMatch;
  }
}
