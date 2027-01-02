-- Make product identity authoritative for import category resolution.
-- Supplier categories are used only when the product name has no confident rule.
CREATE OR REPLACE FUNCTION public.rivocity_resolve_leaf_category(
  p_product_name text,
  p_source_category text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_name text := lower(trim(coalesce(p_product_name, '')));
  v_source text := lower(trim(coalesce(p_source_category, '')));
  v_leaf text;
  v_id uuid;
BEGIN
  -- High-confidence product-name rules run BEFORE supplier category fallback.
  -- Use token boundaries for short/common words to avoid substring collisions.
  v_leaf := CASE
    WHEN v_name ~ '(^|[^a-z])(poha|murmura|puffed rice|basmati rice|rice)([^a-z]|$)' THEN 'Rice & Rice Products'
    WHEN v_name ~ '(manchow|munchow|instant soup|tomato soup|hot and sour soup|soup mix|soup)' THEN 'Ready-to-Cook Staples'
    WHEN v_name ~ '(shampoo|conditioner|hair oil|hair serum|hair styling|hair wax)' THEN 'Hair Care'
    WHEN v_name ~ '(toothpaste|tooth brush|toothbrush|mouthwash|dental floss|toothpick)' THEN 'Oral Care'
    WHEN v_name ~ '(face primer|makeup primer|nail paint|lipstick|kajal|foundation|concealer|mascara|eyeliner)' THEN 'Makeup & Cosmetics'
    WHEN v_name ~ '(face wash|facewash|facial cleanser|moisturizer|sunscreen|face scrub|skin care|face cream|toner|micellar|sheet mask|lip mask|retinol|niacinamide)' THEN 'Skin Care'
    WHEN v_name ~ '(deodorant|perfume|fragrance|eau de parfum|body spray)' THEN 'Deodorants & Fragrances'
    WHEN v_name ~ '(soap|bathing bar|bath bar|body wash|body lotion|handwash|hand wash|hand sanitizer|sanitizer|talc)' THEN 'Bath & Body Care'
    WHEN v_name ~ '(energy drink|sports drink|electrolyte drink)' THEN 'Health & Energy Drinks'
    WHEN v_name ~ '(juice|fruit drink|mango drink|pineapple drink|orange drink|apple drink|fruit nectar|fruit punch|lemon shot)' THEN 'Fruit Juices & Drinks'
    WHEN v_name ~ '(cola|soft drink|soda|lemon lime|pepsi|coca.?cola|diet coke|sting)' THEN 'Soft Drinks & Soda'
    WHEN v_name ~ '(mineral water|packaged drinking water|club soda)' THEN 'Packaged Water'
    WHEN v_name ~ '(^|[^a-z])(tea|coffee)([^a-z]|$)' THEN 'Tea & Coffee'
    WHEN v_name ~ '(oats|muesli|cornflakes|cereal|granola)' THEN 'Breakfast & Cereals'
    WHEN v_name ~ '(chips|crisps|wafer|puffcorn)' THEN 'Chips & Crisps'
    WHEN v_name ~ '(biscuit|cookie|cracker|rusk|parle-g)' THEN 'Biscuits & Cookies'
    WHEN v_name ~ '(namkeen|bhujia|sev|farsan|mixture|haldiram|chivda|bhakarwadi)' THEN 'Namkeen & Savoury Snacks'
    WHEN v_name ~ '(chocolate|candy|candies|toffee)' THEN 'Chocolates & Candies'
    WHEN v_name ~ '(noodle|pasta|vermicelli|maggi|chowmein|chow mein|hakka)' THEN 'Instant Noodles & Pasta'
    WHEN v_name ~ '(mtr breakfast|breakfast mix|ready to eat|chapati)' THEN 'Ready-to-Cook Staples'
    WHEN v_name ~ '(masala|spice|turmeric|cumin|pepper|chilli powder|chili powder|haldi)' THEN 'Spices & Masalas'
    WHEN v_name ~ '(^|[^a-z])(atta|flour|maida|besan|sooji|suji|jowar|ragi)([^a-z]|$)' THEN 'Atta, Flour & Sooji'
    WHEN v_name ~ '(dal|pulses|lentil|rajma|chana)' THEN 'Dals, Pulses & Beans'
    WHEN v_name ~ '(salt|sugar|jaggery|gur|sweetener)' THEN 'Salt, Sugar & Sweeteners'
    WHEN v_name ~ '(almond|cashew|kaju|pistachio|pista|raisin|walnut|peanut|dry fruit)' THEN 'Dry Fruits, Nuts & Seeds'
    WHEN v_name ~ '(pickle|chutney|ketchup|sauce|vinegar|mayonnaise|sandwich spread)' THEN 'Pickles, Chutneys & Condiments'
    WHEN v_name ~ '(ghee|butter)' THEN 'Butter & Ghee'
    WHEN v_name ~ 'cheese' THEN 'Cheese'
    WHEN v_name ~ '(paneer|tofu)' THEN 'Paneer & Tofu'
    WHEN v_name ~ '(curd|yogurt)' THEN 'Curd & Yogurt'
    WHEN v_name ~ '(milk|lassi|buttermilk)' THEN 'Milk & Milk Drinks'
    WHEN v_name ~ '(bread|bun|pav|cake|muffin|croissant|bakery)' THEN 'Bakery'
    WHEN v_name ~ '(kela patta tray)' THEN 'Kitchen Tools & Utensils'
    WHEN v_name ~ '(ankalipi|textbook|story book|workbook|novel|school book|educational book|primer)' THEN 'Books & Educational Material'
    ELSE NULL
  END;

  -- If name classification is inconclusive, accept only an exact active leaf label.
  IF v_leaf IS NULL AND v_source <> '' AND v_source NOT IN ('other', 'other & miscellaneous') THEN
    SELECT c.name INTO v_leaf
    FROM public.product_categories c
    JOIN public.product_categories parent ON parent.id = c.parent_id
    WHERE lower(trim(c.name)) = v_source
      AND c.parent_id IS NOT NULL
      AND c.status = 'active'
      AND parent.status = 'active'
    LIMIT 1;
  END IF;

  IF v_leaf IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT c.id INTO v_id
  FROM public.product_categories c
  JOIN public.product_categories parent ON parent.id = c.parent_id
  WHERE lower(trim(c.name)) = lower(trim(v_leaf))
    AND c.parent_id IS NOT NULL
    AND c.status = 'active'
    AND parent.status = 'active'
  LIMIT 1;

  RETURN v_id;
END;
$function$;
