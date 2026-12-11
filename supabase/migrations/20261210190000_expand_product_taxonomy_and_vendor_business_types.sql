-- Expand RivoCity's product taxonomy while preserving every existing category UUID.
-- Product categories describe products; vendor business categories describe shops.

ALTER TABLE public.product_categories
  ADD COLUMN IF NOT EXISTS parent_id uuid REFERENCES public.product_categories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_visible_in_storefront boolean NOT NULL DEFAULT true;

UPDATE public.product_categories
SET slug = trim(both '-' from regexp_replace(
  regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'),
  '-+', '-', 'g'
))
WHERE slug IS NULL OR btrim(slug) = '';

ALTER TABLE public.product_categories
  ALTER COLUMN slug SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS product_categories_slug_uidx
  ON public.product_categories(slug);
CREATE INDEX IF NOT EXISTS product_categories_parent_order_idx
  ON public.product_categories(parent_id, display_order, name);
CREATE INDEX IF NOT EXISTS product_categories_active_parent_idx
  ON public.product_categories(status, parent_id, display_order);

-- The existing table already has public-read and admin-write policies.
-- Enable RLS so those policies are actually enforced.
ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;

WITH roots(slug, name, display_order, icon) AS (
  VALUES
    ('grocery-staples', 'Grocery & Staples', 1, 'shopping-basket'),
    ('fresh-produce', 'Fresh Produce', 2, 'carrot'),
    ('dairy-eggs-bakery', 'Dairy, Eggs & Bakery', 3, 'milk'),
    ('snacks-packaged-foods', 'Snacks & Packaged Foods', 4, 'cookie'),
    ('drinks-beverages', 'Drinks & Beverages', 5, 'cup-soda'),
    ('meat-fish-seafood', 'Meat, Fish & Seafood', 6, 'beef'),
    ('beauty-personal-care', 'Beauty & Personal Care', 7, 'sparkles'),
    ('health-wellness-pharmacy', 'Health, Wellness & Pharmacy', 8, 'heart-pulse'),
    ('baby-kids', 'Baby & Kids', 9, 'baby'),
    ('household-cleaning', 'Household & Cleaning', 10, 'spray-can'),
    ('home-living', 'Home & Living', 11, 'house'),
    ('furniture-home-decor', 'Furniture & Home Decor', 12, 'armchair'),
    ('electronics-appliances', 'Electronics & Appliances', 13, 'monitor'),
    ('mobiles-accessories', 'Mobiles & Accessories', 14, 'smartphone'),
    ('fashion-footwear', 'Fashion & Footwear', 15, 'shirt'),
    ('books-stationery-office', 'Books, Stationery & Office', 16, 'book-open'),
    ('toys-games-hobbies', 'Toys, Games & Hobbies', 17, 'toy-brick'),
    ('sports-fitness', 'Sports & Fitness', 18, 'dumbbell'),
    ('automotive-hardware-tools', 'Automotive, Hardware & Tools', 19, 'wrench'),
    ('pet-supplies', 'Pet Supplies', 20, 'paw-print'),
    ('gifts-flowers-local-specialty', 'Gifts, Flowers & Local Specialty', 21, 'gift'),
    ('other-department', 'Other & Miscellaneous', 22, 'package')
)
INSERT INTO public.product_categories
  (name, slug, status, display_order, icon, requires_drug_license, is_featured, is_visible_in_storefront)
SELECT name, slug, 'active', display_order, icon, false, true, true
FROM roots
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    status = 'active',
    display_order = EXCLUDED.display_order,
    icon = EXCLUDED.icon,
    is_featured = true,
    is_visible_in_storefront = true,
    updated_at = now();

-- Preserve existing category IDs and all existing product/family references.
WITH legacy(slug, parent_slug, display_order, description) AS (
  VALUES
    ('grocery', 'grocery-staples', 1, 'Legacy Grocery category. Use more specific children for new catalogue entries.'),
    ('fruits-vegetables', 'fresh-produce', 1, 'Legacy combined fresh produce category.'),
    ('dairy', 'dairy-eggs-bakery', 1, 'Legacy Dairy category.'),
    ('bakery', 'dairy-eggs-bakery', 2, 'Legacy Bakery category.'),
    ('meat', 'meat-fish-seafood', 1, 'Legacy Meat category.'),
    ('seafood', 'meat-fish-seafood', 2, 'Legacy Seafood category.'),
    ('beverages', 'drinks-beverages', 1, 'Legacy Beverages category.'),
    ('medical', 'health-wellness-pharmacy', 1, 'Medical and pharmacy products; drug-licence rules apply.'),
    ('personal-care', 'beauty-personal-care', 1, 'Legacy Personal Care category.'),
    ('home-kitchen', 'home-living', 1, 'Legacy Home & Kitchen category.'),
    ('electronics', 'electronics-appliances', 1, 'Legacy Electronics category.'),
    ('stationery', 'books-stationery-office', 1, 'Legacy Stationery category.'),
    ('pet-food', 'pet-supplies', 1, 'Legacy Pet Food category.'),
    ('other', 'other-department', 1, 'Legacy Other category.')
)
UPDATE public.product_categories c
SET parent_id = p.id,
    display_order = legacy.display_order,
    description = COALESCE(c.description, legacy.description),
    updated_at = now()
FROM legacy
JOIN public.product_categories p ON p.slug = legacy.parent_slug
WHERE c.slug = legacy.slug;

-- Leaf categories. Existing categories above remain valid leaf nodes, so current
-- product and family assignments are not silently reclassified.
WITH leaves(parent_slug, slug, name, display_order, requires_drug_license) AS (
  VALUES
    ('grocery-staples','rice-rice-products','Rice & Rice Products',10,false),
    ('grocery-staples','atta-flour-sooji','Atta, Flour & Sooji',20,false),
    ('grocery-staples','dals-pulses-beans','Dals, Pulses & Beans',30,false),
    ('grocery-staples','edible-oils-ghee','Edible Oils & Ghee',40,false),
    ('grocery-staples','spices-masalas','Spices & Masalas',50,false),
    ('grocery-staples','salt-sugar-sweeteners','Salt, Sugar & Sweeteners',60,false),
    ('grocery-staples','dry-fruits-nuts-seeds','Dry Fruits, Nuts & Seeds',70,false),
    ('grocery-staples','breakfast-cereals','Breakfast & Cereals',80,false),
    ('grocery-staples','pickles-chutneys-condiments','Pickles, Chutneys & Condiments',90,false),
    ('grocery-staples','ready-to-cook-staples','Ready-to-Cook Staples',100,false),
    ('grocery-staples','canned-packed-staples','Canned & Packed Staples',110,false),

    ('fresh-produce','fresh-fruits','Fresh Fruits',10,false),
    ('fresh-produce','fresh-vegetables','Fresh Vegetables',20,false),
    ('fresh-produce','leafy-greens-herbs','Leafy Greens & Herbs',30,false),
    ('fresh-produce','cut-fruits-vegetables','Cut Fruits & Vegetables',40,false),

    ('dairy-eggs-bakery','milk-milk-drinks','Milk & Milk Drinks',10,false),
    ('dairy-eggs-bakery','curd-yogurt','Curd & Yogurt',20,false),
    ('dairy-eggs-bakery','paneer-tofu','Paneer & Tofu',30,false),
    ('dairy-eggs-bakery','cheese','Cheese',40,false),
    ('dairy-eggs-bakery','butter-ghee','Butter & Ghee',50,false),
    ('dairy-eggs-bakery','eggs','Eggs',60,false),
    ('dairy-eggs-bakery','cream-desserts','Cream & Dairy Desserts',70,false),

    ('snacks-packaged-foods','biscuits-cookies','Biscuits & Cookies',10,false),
    ('snacks-packaged-foods','chips-crisps','Chips & Crisps',20,false),
    ('snacks-packaged-foods','namkeen-savoury-snacks','Namkeen & Savoury Snacks',30,false),
    ('snacks-packaged-foods','chocolates-candies','Chocolates & Candies',40,false),
    ('snacks-packaged-foods','indian-sweets','Indian Sweets',50,false),
    ('snacks-packaged-foods','instant-noodles-pasta','Instant Noodles & Pasta',60,false),
    ('snacks-packaged-foods','frozen-ready-to-eat','Frozen & Ready-to-Eat Foods',70,false),
    ('snacks-packaged-foods','popcorn-snack-bars','Popcorn & Snack Bars',80,false),

    ('drinks-beverages','packaged-water','Packaged Water',10,false),
    ('drinks-beverages','soft-drinks-soda','Soft Drinks & Soda',20,false),
    ('drinks-beverages','fruit-juices-drinks','Fruit Juices & Drinks',30,false),
    ('drinks-beverages','tea-coffee','Tea & Coffee',40,false),
    ('drinks-beverages','health-energy-drinks','Health & Energy Drinks',50,false),
    ('drinks-beverages','syrups-concentrates','Syrups & Concentrates',60,false),

    ('meat-fish-seafood','chicken-poultry','Chicken & Poultry',10,false),
    ('meat-fish-seafood','mutton-lamb','Mutton & Lamb',20,false),
    ('meat-fish-seafood','fresh-fish','Fresh Fish',30,false),
    ('meat-fish-seafood','prawns-seafood','Prawns & Seafood',40,false),
    ('meat-fish-seafood','frozen-meat-seafood','Frozen Meat & Seafood',50,false),

    ('beauty-personal-care','skin-care','Skin Care',10,false),
    ('beauty-personal-care','hair-care','Hair Care',20,false),
    ('beauty-personal-care','oral-care','Oral Care',30,false),
    ('beauty-personal-care','bath-body-care','Bath & Body Care',40,false),
    ('beauty-personal-care','deodorants-fragrances','Deodorants & Fragrances',50,false),
    ('beauty-personal-care','makeup-cosmetics','Makeup & Cosmetics',60,false),
    ('beauty-personal-care','mens-grooming','Men''s Grooming',70,false),
    ('beauty-personal-care','feminine-hygiene','Feminine Hygiene',80,false),

    ('health-wellness-pharmacy','otc-medicines','OTC Medicines',10,true),
    ('health-wellness-pharmacy','prescription-medicines','Prescription Medicines',20,true),
    ('health-wellness-pharmacy','medical-devices-equipment','Medical Devices & Equipment',30,true),
    ('health-wellness-pharmacy','first-aid-support','First Aid & Supports',40,true),
    ('health-wellness-pharmacy','health-nutrition','Health & Nutrition',50,false),
    ('health-wellness-pharmacy','vitamins-supplements','Vitamins & Supplements',60,false),

    ('baby-kids','baby-food-formula','Baby Food & Formula',10,false),
    ('baby-kids','diapers-wipes','Diapers & Wipes',20,false),
    ('baby-kids','baby-bath-skincare','Baby Bath & Skin Care',30,false),
    ('baby-kids','baby-gear-accessories','Baby Gear & Accessories',40,false),
    ('baby-kids','kids-care-school','Kids Care & School Essentials',50,false),

    ('household-cleaning','laundry-detergents','Laundry & Detergents',10,false),
    ('household-cleaning','dishwash-cleaners','Dishwash & Kitchen Cleaners',20,false),
    ('household-cleaning','home-surface-cleaners','Home & Surface Cleaners',30,false),
    ('household-cleaning','toilet-bathroom-cleaners','Toilet & Bathroom Cleaners',40,false),
    ('household-cleaning','tissues-paper-products','Tissues & Paper Products',50,false),
    ('household-cleaning','insect-repellents','Insect Repellents',60,false),
    ('household-cleaning','air-fresheners','Air Fresheners',70,false),

    ('home-living','cookware-bakeware','Cookware & Bakeware',10,false),
    ('home-living','kitchen-tools-utensils','Kitchen Tools & Utensils',20,false),
    ('home-living','food-storage-containers','Food Storage & Containers',30,false),
    ('home-living','home-organization','Home Organization',40,false),
    ('home-living','small-home-appliances','Small Home Appliances',50,false),
    ('home-living','bathroom-essentials','Bathroom Essentials',60,false),

    ('furniture-home-decor','living-room-furniture','Living Room Furniture',10,false),
    ('furniture-home-decor','bedroom-furniture','Bedroom Furniture',20,false),
    ('furniture-home-decor','mattresses-bedding','Mattresses & Bedding',30,false),
    ('furniture-home-decor','lighting-lamps','Lighting & Lamps',40,false),
    ('furniture-home-decor','home-furnishings-decor','Home Furnishings & Decor',50,false),

    ('electronics-appliances','televisions','Televisions',10,false),
    ('electronics-appliances','audio-speakers','Audio & Speakers',20,false),
    ('electronics-appliances','computers-laptops','Computers & Laptops',30,false),
    ('electronics-appliances','printers-scanners','Printers & Scanners',40,false),
    ('electronics-appliances','large-home-appliances','Large Home Appliances',50,false),
    ('electronics-appliances','small-electrical-appliances','Small Electrical Appliances',60,false),
    ('electronics-appliances','cameras-accessories','Cameras & Accessories',70,false),

    ('mobiles-accessories','smartphones','Smartphones',10,false),
    ('mobiles-accessories','mobile-cases-protection','Mobile Cases & Protection',20,false),
    ('mobiles-accessories','chargers-cables-power-banks','Chargers, Cables & Power Banks',30,false),
    ('mobiles-accessories','wearables-smartwatches','Wearables & Smartwatches',40,false),
    ('mobiles-accessories','tablets-accessories','Tablets & Accessories',50,false),

    ('fashion-footwear','mens-clothing','Men''s Clothing',10,false),
    ('fashion-footwear','womens-clothing','Women''s Clothing',20,false),
    ('fashion-footwear','kids-clothing','Kids'' Clothing',30,false),
    ('fashion-footwear','mens-footwear','Men''s Footwear',40,false),
    ('fashion-footwear','womens-footwear','Women''s Footwear',50,false),
    ('fashion-footwear','kids-footwear','Kids'' Footwear',60,false),
    ('fashion-footwear','bags-wallets-accessories','Bags, Wallets & Accessories',70,false),

    ('books-stationery-office','books-education','Books & Educational Material',10,false),
    ('books-stationery-office','office-supplies','Office Supplies',20,false),
    ('books-stationery-office','art-craft-supplies','Art & Craft Supplies',30,false),
    ('books-stationery-office','school-essentials','School Essentials',40,false),

    ('toys-games-hobbies','toys-action-figures','Toys & Action Figures',10,false),
    ('toys-games-hobbies','board-card-games','Board & Card Games',20,false),
    ('toys-games-hobbies','video-game-accessories','Video Game Accessories',30,false),
    ('toys-games-hobbies','musical-hobby-craft','Musical, Hobby & Craft',40,false),

    ('sports-fitness','fitness-exercise-equipment','Fitness & Exercise Equipment',10,false),
    ('sports-fitness','sports-equipment','Sports Equipment',20,false),
    ('sports-fitness','outdoor-camping','Outdoor & Camping',30,false),
    ('sports-fitness','cycling-accessories','Cycling & Accessories',40,false),

    ('automotive-hardware-tools','car-bike-accessories','Car & Bike Accessories',10,false),
    ('automotive-hardware-tools','car-bike-care','Car & Bike Care',20,false),
    ('automotive-hardware-tools','tools-hardware','Tools & Hardware',30,false),
    ('automotive-hardware-tools','electrical-supplies','Electrical Supplies',40,false),
    ('automotive-hardware-tools','plumbing-building-materials','Plumbing & Building Materials',50,false),

    ('pet-supplies','pet-food-treats','Pet Food & Treats',10,false),
    ('pet-supplies','pet-grooming-care','Pet Grooming & Care',20,false),
    ('pet-supplies','pet-toys-accessories','Pet Toys & Accessories',30,false),

    ('gifts-flowers-local-specialty','flowers-plants','Flowers & Plants',10,false),
    ('gifts-flowers-local-specialty','gifts-occasion-items','Gifts & Occasion Items',20,false),
    ('gifts-flowers-local-specialty','regional-local-products','Regional & Local Products',30,false),
    ('gifts-flowers-local-specialty','pooja-festival-items','Pooja & Festival Items',40,false)
)
INSERT INTO public.product_categories
  (name, slug, parent_id, status, display_order, requires_drug_license, is_visible_in_storefront)
SELECT l.name, l.slug, p.id, 'active', l.display_order, l.requires_drug_license, true
FROM leaves l
JOIN public.product_categories p ON p.slug = l.parent_slug
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    parent_id = EXCLUDED.parent_id,
    status = 'active',
    display_order = EXCLUDED.display_order,
    requires_drug_license = EXCLUDED.requires_drug_license,
    is_visible_in_storefront = true,
    updated_at = now();

-- Separate shop/business types from the product taxonomy.
CREATE TABLE IF NOT EXISTS public.vendor_business_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  display_order integer NOT NULL DEFAULT 0,
  requires_drug_license boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vendors
  ADD COLUMN IF NOT EXISTS business_category_id uuid
  REFERENCES public.vendor_business_categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS vendors_business_category_id_idx
  ON public.vendors(business_category_id);

WITH business_types(slug, name, display_order, requires_drug_license) AS (
  VALUES
    ('grocery-store','Grocery Store',1,false),
    ('supermarket','Supermarket',2,false),
    ('convenience-store','Convenience Store',3,false),
    ('general-store','General Store',4,false),
    ('pharmacy','Pharmacy',5,true),
    ('fruit-vegetable-store','Fruit & Vegetable Store',6,false),
    ('dairy-store','Dairy Store',7,false),
    ('bakery','Bakery',8,false),
    ('meat-poultry-shop','Meat & Poultry Shop',9,false),
    ('seafood-shop','Seafood Shop',10,false),
    ('beverage-store','Beverage Store',11,false),
    ('pet-store','Pet Store',12,false),
    ('electronics-store','Electronics Store',13,false),
    ('mobile-computer-store','Mobile & Computer Store',14,false),
    ('fashion-footwear-store','Fashion & Footwear Store',15,false),
    ('beauty-personal-care-store','Beauty & Personal Care Store',16,false),
    ('home-kitchen-store','Home & Kitchen Store',17,false),
    ('furniture-decor-store','Furniture & Decor Store',18,false),
    ('stationery-book-store','Stationery & Book Store',19,false),
    ('hardware-building-store','Hardware & Building Materials Store',20,false),
    ('automotive-accessories-store','Automotive & Accessories Store',21,false),
    ('sports-fitness-store','Sports & Fitness Store',22,false),
    ('gift-flower-store','Gift & Flower Shop',23,false),
    ('other-business','Other',24,false)
)
INSERT INTO public.vendor_business_categories (slug, name, status, display_order, requires_drug_license)
SELECT slug, name, 'active', display_order, requires_drug_license
FROM business_types
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    status = 'active',
    display_order = EXCLUDED.display_order,
    requires_drug_license = EXCLUDED.requires_drug_license,
    updated_at = now();

-- Preserve legacy category_id values while giving every existing vendor a
-- separate business type for the registration and store-management screens.
UPDATE public.vendors v
SET business_category_id = b.id
FROM public.product_categories pc
JOIN public.vendor_business_categories b
  ON b.slug = CASE lower(pc.name)
    WHEN 'grocery' THEN 'grocery-store'
    WHEN 'medical' THEN 'pharmacy'
    WHEN 'dairy' THEN 'dairy-store'
    WHEN 'bakery' THEN 'bakery'
    WHEN 'fruits & vegetables' THEN 'fruit-vegetable-store'
    WHEN 'meat' THEN 'meat-poultry-shop'
    WHEN 'seafood' THEN 'seafood-shop'
    WHEN 'beverages' THEN 'beverage-store'
    WHEN 'personal care' THEN 'beauty-personal-care-store'
    WHEN 'home & kitchen' THEN 'home-kitchen-store'
    WHEN 'electronics' THEN 'electronics-store'
    WHEN 'stationery' THEN 'stationery-book-store'
    WHEN 'pet food' THEN 'pet-store'
    ELSE 'other-business'
  END
WHERE pc.id = v.category_id
  AND v.business_category_id IS NULL;

UPDATE public.vendors v
SET business_category_id = b.id
FROM public.vendor_business_categories b
WHERE b.slug = 'other-business'
  AND v.business_category_id IS NULL;

-- Normalize legacy profile category arrays from product-category UUIDs/names
-- to canonical vendor business-type names.
UPDATE public.vendor_profiles vp
SET categories = COALESCE((
  SELECT array_agg(DISTINCT b.name ORDER BY b.name)
  FROM unnest(COALESCE(vp.categories, ARRAY[]::text[])) AS old(value)
  LEFT JOIN public.product_categories pc
    ON pc.id::text = old.value OR lower(pc.name) = lower(old.value)
  JOIN public.vendor_business_categories b
    ON b.slug = CASE lower(COALESCE(pc.name, old.value))
      WHEN 'grocery' THEN 'grocery-store'
      WHEN 'medical' THEN 'pharmacy'
      WHEN 'dairy' THEN 'dairy-store'
      WHEN 'bakery' THEN 'bakery'
      WHEN 'fruits & vegetables' THEN 'fruit-vegetable-store'
      WHEN 'meat' THEN 'meat-poultry-shop'
      WHEN 'seafood' THEN 'seafood-shop'
      WHEN 'beverages' THEN 'beverage-store'
      WHEN 'personal care' THEN 'beauty-personal-care-store'
      WHEN 'home & kitchen' THEN 'home-kitchen-store'
      WHEN 'electronics' THEN 'electronics-store'
      WHEN 'stationery' THEN 'stationery-book-store'
      WHEN 'pet food' THEN 'pet-store'
      ELSE 'other-business'
    END
), ARRAY[]::text[]),
updated_at = now()
WHERE COALESCE(cardinality(vp.categories), 0) > 0;

ALTER TABLE public.vendor_business_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vendor_business_categories_public_read ON public.vendor_business_categories;
CREATE POLICY vendor_business_categories_public_read
  ON public.vendor_business_categories
  FOR SELECT TO anon, authenticated
  USING (status = 'active');

DROP POLICY IF EXISTS vendor_business_categories_admin_all ON public.vendor_business_categories;
CREATE POLICY vendor_business_categories_admin_all
  ON public.vendor_business_categories
  FOR ALL TO authenticated
  USING (is_admin())
  WITH CHECK (is_admin());

COMMENT ON TABLE public.product_categories IS
  'Hierarchical product taxonomy. Parent rows are browse departments; child rows are assignable product categories.';
COMMENT ON COLUMN public.product_categories.parent_id IS
  'Parent department. Product listings and universal product families should reference leaf categories.';
COMMENT ON TABLE public.vendor_business_categories IS
  'Shop/business types selected during vendor registration; intentionally separate from product taxonomy.';
COMMENT ON COLUMN public.vendors.business_category_id IS
  'Canonical shop/business type. Legacy category_id is retained for backward compatibility.';
