import { ParsedProduct, CategoryMatch } from './types';

/**
 * Reusable static internal category keyword mapping configuration.
 * Strictly aligned with valid target database category names.
 */
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  'Biscuits & Cookies': ['biscuit', 'cookie', 'parle g', 'britannia', 'rusk'],
  'Bakery': ['bread', 'bun', 'pav', 'cake', 'pastry', 'croissant', 'muffin', 'toast', 'yeast'],
  'Milk & Milk Drinks': ['milk', 'taaza', 'toned milk', 'full cream', 'skimmed milk', 'flavoured milk'],
  'Curd & Yogurt': ['curd', 'dahi', 'yogurt', 'lassi', 'buttermilk'],
  'Paneer & Tofu': ['paneer', 'tofu'],
  'Butter & Ghee': ['butter', 'ghee', 'makhan', 'makhhan'],
  'Cheese': ['cheese'],
  'Dairy': ['dairy product', 'condensed milk', 'whey', 'khoya', 'mawa'],
  'Skin Care': ['face wash', 'facewash', 'facial cleanser', 'purifying neem', 'acno fight', 'skin cream', 'moisturizer', 'sunscreen', 'serum'],
  'Hair Care': ['shampoo', 'hair oil', 'conditioner', 'hair color'],
  'Oral Care': ['toothpaste', 'toothbrush', 'mouthwash', 'dental floss'],
  'Bath & Body Care': ['hand wash', 'handwash', 'hand soap', 'body soap', 'bathing bar', 'bath soap', 'beauty bar', 'soap', 'body wash', 'body lotion', 'dettol', 'lifebuoy', 'lux', 'dove'],
  'Deodorants & Fragrances': ['deodorant', 'perfume', 'body spray', 'fragrance'],
  'Makeup & Cosmetics': ['makeup', 'lipstick', 'foundation', 'mascara', 'nail polish'],
  'Feminine Hygiene': ['sanitary pad', 'sanitary napkin', 'tampon', 'menstrual cup'],
  'Chargers, Cables & Power Banks': ['charger', 'charging cable', 'usb cable', 'power bank', 'type c cable'],
  'Audio & Speakers': ['earphone', 'headphone', 'speaker', 'bluetooth audio'],
  'Large Home Appliances': ['refrigerator', 'washing machine', 'air conditioner', 'microwave oven'],
  'Small Home Appliances': ['mixer grinder', 'blender', 'kettle', 'juicer', 'toaster'],
  'Living Room Furniture': ['sofa', 'couch', 'coffee table', 'tv unit'],
  'Bedroom Furniture': ['bed', 'wardrobe', 'dressing table'],
  'Mattresses & Bedding': ['mattress', 'pillow', 'bedsheet', 'blanket'],
  'Chips & Crisps': ['chips', 'crisps', 'wafers'],
  'Namkeen & Savoury Snacks': ['namkeen', 'bhujia', 'sev', 'mixture', 'farsan'],
  'Chocolates & Candies': ['chocolate', 'candy', 'toffee', 'confectionery'],
  'Indian Sweets': ['ladoo', 'barfi', 'sweet', 'halwa', 'pedha', 'gulab jamun', 'rasgulla', 'kaju katli', 'son papdi'],
  'Rice & Rice Products': ['rice', 'basmati', 'poha', 'murmura', 'puffed rice'],
  'Atta, Flour & Sooji': ['atta', 'flour', 'maida', 'sooji', 'suji', 'besan', 'rava'],
  'Dals, Pulses & Beans': ['dal', 'pulses', 'lentils', 'rajma', 'chana', 'beans'],
  'Edible Oils & Ghee': ['edible oil', 'cooking oil', 'sunflower oil', 'groundnut oil', 'mustard oil', 'soyabean oil', 'rice bran oil', 'olive oil'],
  'Spices & Masalas': ['spice', 'spices', 'masala', 'turmeric', 'mustard seeds', 'cumin', 'hing', 'chilli powder'],
  'Salt, Sugar & Sweeteners': ['sugar', 'salt', 'jaggery', 'sweetener'],
  'Dry Fruits, Nuts & Seeds': ['almond', 'cashew', 'pistachio', 'raisin', 'walnut', 'peanut', 'seeds'],
  'Pickles, Chutneys & Condiments': ['pickle', 'chutney', 'ketchup', 'sauce', 'vinegar'],
  'Instant Noodles & Pasta': ['pasta', 'noodles', 'vermicelli'],
  'Breakfast & Cereals': ['oats', 'cornflakes', 'muesli', 'cereal', 'granola'],
  'Grocery': ['groceries', 'food products', 'packaged staples', 'honey', 'jam'],
  'Tea & Coffee': ['tea', 'coffee', 'instant coffee', 'green tea'],
  'Soft Drinks & Soda': ['soft drink', 'soft drinks', 'cold drink', 'cola', 'soda', 'carbonated', 'energy drink', 'sports drink'],
  'Packaged Water': ['water bottle', 'packaged water', 'mineral water'],
  'Fruit Juices & Drinks': ['juice', 'fruit drink', 'pineapple drink', 'pineapple juice', 'mango drink', 'fruit nectar', 'nectar'],
  'Beverages': ['beverage', 'energy drink', 'syrup', 'squash'],
  'Fruits & Vegetables': ['apple', 'banana', 'tomato', 'potato', 'onion', 'garlic', 'ginger', 'fruit', 'vegetable', 'mango', 'orange', 'lemon', 'chilli', 'chili', 'capsicum', 'spinach', 'coriander', 'mint', 'cabbage', 'cauliflower', 'carrot', 'cucumber'],
  'Personal Care': ['personal care', 'hygiene products'],
  'Medical': ['tablet', 'capsule', 'syrup', 'injection', 'ointment', 'paracetamol', 'medicine', 'pharmaceutical', 'bandage', 'antiseptic', 'dettol', 'savlon', 'dextrose'],
  'Electronics': ['electronics', 'electrical appliance', 'usb', 'display', 'monitor', 'battery', 'adapter', 'hdmi', 'wire', 'circuit', 'cpu', 'ram', 'ssd', 'hdd', 'mouse', 'keyboard', 'plug', 'socket'],
  'Smartphones': ['phone', 'mobile', 'smartphone', 'sim'],
  'Mobile Cases & Protection': ['tempered', 'case', 'cover', 'screen guard', 'backcover'],
  'Fashion': ['shirt', 'tshirt', 'jeans', 'pants', 'socks', 'jacket', 'shoes', 'clothing', 'trousers', 'saree', 'kurti', 'dress', 'suit', 'innerwear', 'belt', 'scarf', 'denim', 'footwear'],
  'Flowers & Plants': ['rose', 'bouquet', 'flower', 'petal', 'marigold', 'lily', 'jasmine', 'orchid', 'sunflower', 'tulip', 'garland', 'gajra', 'floral'],
  'Tools & Hardware': ['tool', 'screw', 'bolt', 'hammer', 'nail', 'drill', 'wrench', 'pipe', 'nut', 'plier', 'pvc', 'cement', 'paint', 'lock', 'hinge', 'bracket', 'adhesive'],
  'Home & Kitchen': ['home accessory', 'home organization', 'towel', 'curtain', 'glass', 'container', 'mop', 'broom', 'bucket'],
  'Pet Food': ['dog food', 'cat food', 'pet food', 'kibble', 'pedigree', 'whiskas', 'pet treats'],
  'Pet Grooming & Care': ['pet shampoo', 'pet grooming', 'pet brush'],
  'Pet Toys & Accessories': ['pet toy', 'pet leash', 'pet collar', 'pet bed'],
  'Chicken & Poultry': ['chicken', 'poultry', 'broiler'],
  'Mutton & Lamb': ['mutton', 'lamb', 'goat meat'],
  'Fresh Fish': ['fish', 'rohu', 'pomfret', 'surmai', 'salmon'],
  'Prawns & Seafood': ['prawn', 'prawns', 'shrimp', 'crab', 'seafood'],
  'Baby Food & Formula': ['baby food', 'infant formula', 'baby cereal', 'infant food'],
  'Diapers & Wipes': ['diaper', 'diapers', 'baby wipes'],
  'Laundry & Detergents': ['detergent', 'washing powder', 'fabric softener', 'laundry'],
  'Dishwash & Kitchen Cleaners': ['dishwash', 'dish wash', 'dishwashing liquid', 'dishwash bar', 'dishwashing bar', 'vim', 'exo'],
  'Home & Surface Cleaners': ['floor cleaner', 'surface cleaner', 'phenyl', 'disinfectant'],
  'Cookware & Bakeware': ['cookware', 'bakeware', 'frying pan', 'pressure cooker'],
  'Kitchen Tools & Utensils': ['utensil', 'spoon', 'plate', 'knife', 'kitchen tool'],
  'Computers & Laptops': ['laptop', 'desktop computer', 'computer'],
  'Televisions': ['television', 'smart tv', 'led tv'],
  'Books & Educational Material': ['book', 'textbook', 'novel', 'workbook'],
  'Toys & Action Figures': ['toy', 'doll', 'action figure', 'lego'],
  'Board & Card Games': ['board game', 'playing cards', 'chess', 'carrom'],
  'Fitness & Exercise Equipment': ['dumbbell', 'treadmill', 'yoga mat', 'fitness equipment'],
  'Sports Equipment': ['cricket bat', 'football', 'badminton', 'sports equipment'],
  'Car & Bike Accessories': ['car accessory', 'bike accessory', 'helmet', 'motorcycle accessory'],
  'Regional & Local Products': ['local specialty', 'regional product', 'handmade'],
  'Stationery': ['paper', 'pen', 'marker', 'notebook', 'folder', 'stapler', 'ink', 'pencil', 'eraser', 'register', 'diary', 'calculator', 'envelope', 'glue', 'scissors', 'binder', 'ruler']
};

/**
 * Normalizes input string by forcing lowercase and stripping trailing symbols/punctuation.
 */
function normalizeText(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/[^\\w\\s]/g, ' ')
    .replace(/\\s+/g, ' ')
    .trim();
}

/**
 * Calculates Levenshtein similarity distance for typo tolerance.
 */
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
      track[j][i] = Math.min(
        track[j][i - 1] + 1,
        track[j - 1][i] + 1,
        track[j - 1][i - 1] + indicator
      );
    }
  }

  return track[len2][len1];
}

/**
 * Token matching heuristic with typo tolerance computing score from 0 to 100.
 */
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
      const specificity = keywordTokens.length > 1 ? 30 + keywordTokens.length * 8 : 24;
      bestScore = Math.max(bestScore, specificity);
      continue;
    }

    // Permit only conservative one-character tolerance for long, distinctive terms.
    // Short words such as "bar", "vim", "soap", and "spice" must never fuzzy-match.
    if (!isPhrase && keyword.length >= 6) {
      const fuzzyMatch = nameTokens.some(token =>
        token.length >= 6 && levenshteinDistance(token, keyword) === 1
      );
      if (fuzzyMatch) bestScore = Math.max(bestScore, 18);
    }
  }

  return Math.min(bestScore, 100);
}

/**
 * Main module orchestration logic analyzing product info against database-aligned classification mappings.
 * Functional resilience is protected; it safely drops back to a valid fallback definition instead of throwing.
 *
 * @param product The structured parsed candidate row product.
 * @returns An assigned category match payload containing name assignment and structural confidence score.
 */
export function matchCategory(product: ParsedProduct): CategoryMatch {
  const fallbackMatch: CategoryMatch = {
    categoryName: 'Other',
    confidence: 0,
  };

  if (!product || !product.name) {
    return fallbackMatch;
  }

  try {
    const normalizedName = normalizeText(product.name);
    let bestCategory: string = 'Other';
    let maxScore = 0;

    for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
      const score = calculateScore(normalizedName, keywords);
      if (score > maxScore) {
        maxScore = score;
        bestCategory = category;
      }
    }

    const MINIMUM_CONFIDENCE_THRESHOLD = 15;
    if (maxScore < MINIMUM_CONFIDENCE_THRESHOLD) {
      return fallbackMatch;
    }

    return {
      categoryName: bestCategory,
      confidence: maxScore,
    };
  } catch {
    return fallbackMatch;
  }
}