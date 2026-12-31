-- Ensure common fruit-drink invoice names resolve to an active leaf category.
-- This fixes vendor imports such as "Daily Pineapple Drink 160 ml" without
-- weakening catalogue identity matching or creating duplicate universal SKUs.

CREATE OR REPLACE FUNCTION public.rivocity_resolve_leaf_category(
  p_product_name text,
  p_source_category text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
  v_name text := lower(coalesce(p_product_name,''));
  v_source text := lower(trim(coalesce(p_source_category,'')));
  v_leaf text;
  v_id uuid;
BEGIN
  SELECT c.id INTO v_id
  FROM public.product_categories c
  WHERE lower(trim(c.name)) = v_source
    AND c.parent_id IS NOT NULL
    AND c.status = 'active';

  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  v_leaf := CASE
    WHEN v_name ~ '(shampoo|conditioner|hair oil|hair serum|hair styling|hair wax)' THEN 'Hair Care'
    WHEN v_name ~ '(toothpaste|tooth brush|toothbrush|mouthwash|dental floss|closeup|colgate|cibaca)' THEN 'Oral Care'
    WHEN v_name ~ '(face wash|facewash|facial cleanser|cleanser|serum|moistur|sunscreen|face scrub|skincare|skin care|face cream|face peel|toner|micellar|sheet mask|lip mask|primer|makeup|retinol|niacinamide|pond.s|ponds|glow lovely|fair & lovely|vaseline|nivea creme|derma co|lakm|simple)' THEN 'Skin Care'
    WHEN v_name ~ '(deodorant|perfume|fragrance|eau de parfum|body spray|setting spray)' THEN 'Deodorants & Fragrances'
    WHEN v_name ~ '(soap|body wash|body lotion|handwash|hand wash|talc|prickly heat|hand sanitizer|sanitizer)' THEN 'Bath & Body Care'
    WHEN v_name ~ '(diaper|baby wipe|baby wipes|huggies|pampers|whisper|kotex|sanitary napkin)' THEN
      CASE WHEN v_name ~ '(whisper|kotex|sanitary napkin)' THEN 'Feminine Hygiene' ELSE 'Diapers & Wipes' END
    WHEN v_name ~ '(baby massage oil|baby skin|baby lotion|baby bath|dabur lal tail)' THEN 'Baby Bath & Skin Care'
    WHEN v_name ~ '(infant formula|baby food|baby cereal|nan pro)' THEN 'Baby Food & Formula'
    WHEN v_name ~ '(floor cleaner|surface cleaner|disinfectant|phenyl|toilet cleaner|harpic|flushmatic|domex)' THEN 'Toilet & Bathroom Cleaners'
    WHEN v_name ~ '(detergent|washing powder|fabric conditioner|fabric softener|fabric whitener|stain remover|surf excel|rin |rin$|ujala|vanish|sunlight|matic liquid)' THEN 'Laundry & Detergents'
    WHEN v_name ~ '(dishwash|dish wash|dish soap|vim |vim$|maha bar)' THEN 'Dishwash & Kitchen Cleaners'
    WHEN v_name ~ '(tissue|toilet roll|paper towel|napkin)' THEN 'Tissues & Paper Products'
    WHEN v_name ~ '(mosquito|insect repellent|goodknight|good knight|all out|maxo|mortein|hit insect)' THEN 'Insect Repellents'
    WHEN v_name ~ '(air freshener|room freshener|godrej aer)' THEN 'Air Fresheners'
    WHEN v_name ~ '(chips|crisps|wafer|puffcorn)' THEN 'Chips & Crisps'
    WHEN v_name ~ '(biscuit|cookie|cracker|rusk)' THEN 'Biscuits & Cookies'
    WHEN v_name ~ '(namkeen|bhujia|sev|farsan|mixture|haldiram|chivda|bhakarwadi)' THEN 'Namkeen & Savoury Snacks'
    WHEN v_name ~ '(chocolate|candy|candies|toffee)' THEN 'Chocolates & Candies'
    WHEN v_name ~ '(noodle|pasta|vermicelli|instant soup|maggie)' THEN 'Instant Noodles & Pasta'
    WHEN v_name ~ '(mtr breakfast|breakfast mix|ready to eat|chapati)' THEN 'Ready-to-Cook Staples'
    WHEN v_name ~ '(juice|fruit drink|mango drink|pineapple drink|pineapple juice|orange drink|apple drink|fruit nectar|fruit punch)' THEN 'Fruit Juices & Drinks'
    WHEN v_name ~ '(cola|soft drink|soda|lemon lime|energy drink|sports drink)' THEN 'Soft Drinks & Soda'
    WHEN v_name ~ '(mineral water|packaged drinking water|club soda)' THEN 'Packaged Water'
    WHEN v_name ~ '(tea|coffee)' THEN 'Tea & Coffee'
    WHEN v_name ~ '(oats|muesli|cornflakes|cereal|granola)' THEN 'Breakfast & Cereals'
    WHEN v_name ~ '(masala|spice|turmeric|cumin|pepper|chilli powder|chili powder)' THEN 'Spices & Masalas'
    WHEN v_name ~ '(atta|flour|maida|besan|sooji|suji|jowar|ragi)' THEN 'Atta, Flour & Sooji'
    WHEN v_name ~ '(rice|poha)' THEN 'Rice & Rice Products'
    WHEN v_name ~ '(dal|pulses|lentil|rajma|chana)' THEN 'Dals, Pulses & Beans'
    WHEN v_name ~ '(salt|sugar|jaggery|sweetener)' THEN 'Salt, Sugar & Sweeteners'
    WHEN v_name ~ '(almond|cashew|pistachio|raisin|walnut|peanut|dry fruit)' THEN 'Dry Fruits, Nuts & Seeds'
    WHEN v_name ~ '(pickle|chutney|ketchup|sauce|vinegar|mayonnaise|sandwich spread)' THEN 'Pickles, Chutneys & Condiments'
    WHEN v_name ~ '(ghee|butter|cheese|paneer|curd|yogurt|milk)' THEN
      CASE WHEN v_name ~ '(ghee|butter)' THEN 'Butter & Ghee'
           WHEN v_name ~ 'cheese' THEN 'Cheese'
           WHEN v_name ~ '(paneer|tofu)' THEN 'Paneer & Tofu'
           WHEN v_name ~ '(curd|yogurt)' THEN 'Curd & Yogurt'
           ELSE 'Milk & Milk Drinks' END
    WHEN v_name ~ '(egg)' THEN 'Eggs'
    WHEN v_name ~ '(bread|bun|pav|cake|muffin|croissant|bakery)' THEN 'Bakery'
    WHEN v_name ~ '(green peas|frozen peas|frozen food)' THEN 'Frozen & Ready-to-Eat Foods'
    WHEN v_name ~ '(hajmola)' THEN 'Other'
    WHEN v_name ~ '(pudin hara|vicks|zandu balm|pancharishta|chyawanprash)' THEN 'OTC Medicines'
    WHEN v_name ~ '(air soflen|contact lens|lens solution)' THEN 'Medical Devices & Equipment'
    WHEN v_name ~ '(matchbox)' THEN 'Other'
    WHEN v_name ~ '(agarbatti|dhoop|pooja|aastha)' THEN 'Pooja & Festival Items'
    WHEN v_name ~ '(pat anjali|chyawanprash|health drink)' THEN 'Health & Nutrition'
    WHEN v_name ~ '(mobile phone|smartphone|iphone)' THEN 'Smartphones'
    WHEN v_name ~ '(charger|cable|power bank|earphone|headphone)' THEN 'Chargers, Cables & Power Banks'
    WHEN v_name ~ '(laptop|computer|keyboard|mouse|monitor)' THEN 'Computers & Laptops'
    WHEN v_name ~ '(notebook|pen|pencil|marker|stationery|paper)' THEN 'Stationery'
    WHEN v_name ~ '(dog food|cat food|pet food|kibble)' THEN 'Pet Food & Treats'
    WHEN v_name ~ '(flower|bouquet|rose|garland)' THEN 'Flowers & Plants'
    WHEN v_name ~ '(utensil|cookware|kitchen|container|cooker)' THEN 'Kitchen Tools & Utensils'
    WHEN v_name ~ '(car|bike|motorcycle|helmet)' THEN 'Car & Bike Accessories'
    WHEN v_name ~ '(chicken|poultry)' THEN 'Chicken & Poultry'
    WHEN v_name ~ '(mutton|lamb|goat meat)' THEN 'Mutton & Lamb'
    WHEN v_name ~ '(fish|rohu|pomfret|surmai)' THEN 'Fresh Fish'
    WHEN v_name ~ '(prawn|shrimp|crab|seafood)' THEN 'Prawns & Seafood'
    WHEN v_name ~ '(sofa|chair|table|wardrobe|furniture)' THEN 'Living Room Furniture'
    WHEN v_name ~ '(book|textbook|novel|workbook)' THEN 'Books & Educational Material'
    WHEN v_name ~ '(toy|doll|action figure)' THEN 'Toys & Action Figures'
    WHEN v_name ~ '(board game|playing cards|chess|carrom)' THEN 'Board & Card Games'
    WHEN v_name ~ '(dumbbell|treadmill|yoga mat|fitness)' THEN 'Fitness & Exercise Equipment'
    WHEN v_name ~ '(cricket bat|football|badminton|sports equipment)' THEN 'Sports Equipment'
    WHEN v_name ~ '(hammer|drill|wrench|screw|bolt|hardware)' THEN 'Tools & Hardware'
    WHEN v_name ~ '(gift|greeting card|occasion)' THEN 'Gifts & Occasion Items'
    ELSE NULL
  END;

  IF v_leaf IS NULL THEN
    v_leaf := CASE
      WHEN v_source='grocery & staples' THEN 'Grocery'
      WHEN v_source='fresh produce' THEN 'Fruits & Vegetables'
      WHEN v_source='dairy, eggs & bakery' THEN 'Dairy'
      WHEN v_source='snacks & packaged foods' THEN 'Other'
      WHEN v_source='drinks & beverages' THEN 'Beverages'
      WHEN v_source='meat, fish & seafood' THEN 'Meat'
      WHEN v_source='beauty & personal care' THEN 'Personal Care'
      WHEN v_source='health, wellness & pharmacy' THEN 'Medical'
      WHEN v_source='baby & kids' THEN 'Baby Food & Formula'
      WHEN v_source='household & cleaning' THEN 'Home & Surface Cleaners'
      WHEN v_source='home & living' THEN 'Home & Kitchen'
      WHEN v_source='electronics & appliances' THEN 'Electronics'
      WHEN v_source='mobiles & accessories' THEN 'Smartphones'
      WHEN v_source='fashion & footwear' THEN 'Fashion'
      WHEN v_source='books, stationery & office' THEN 'Stationery'
      WHEN v_source='toys, games & hobbies' THEN 'Toys & Action Figures'
      WHEN v_source='sports & fitness' THEN 'Sports Equipment'
      WHEN v_source='automotive, hardware & tools' THEN 'Tools & Hardware'
      WHEN v_source='pet supplies' THEN 'Pet Food'
      WHEN v_source='gifts, flowers & local specialty' THEN 'Other'
      WHEN v_source='other & miscellaneous' THEN 'Other'
      ELSE NULL
    END;
  END IF;

  IF v_leaf IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT c.id INTO v_id
  FROM public.product_categories c
  JOIN public.product_categories p ON p.id = c.parent_id
  WHERE lower(trim(c.name)) = lower(trim(v_leaf))
    AND c.parent_id IS NOT NULL
    AND c.status = 'active'
    AND p.status = 'active';

  RETURN v_id;
END;
$function$;

COMMENT ON FUNCTION public.rivocity_resolve_leaf_category(text,text) IS
'Resolves vendor and admin product imports to active leaf categories. Includes explicit fruit-drink naming patterns for supplier invoice descriptions.';
