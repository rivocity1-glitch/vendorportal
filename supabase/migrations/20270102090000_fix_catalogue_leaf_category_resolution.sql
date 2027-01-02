-- RivoCity: prevent incorrect catalogue category inference for new imports.
-- Only return active leaf categories that exist in the live product taxonomy.
-- Unknown/ambiguous products remain for category review instead of defaulting to Grocery/Other.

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
  -- Trust an explicit active leaf category, but never treat "Other" as a
  -- confident classification. It must be resolved from the product identity.
  IF v_source <> '' AND v_source NOT IN ('other', 'other & miscellaneous') THEN
    SELECT c.id INTO v_id
    FROM public.product_categories c
    JOIN public.product_categories parent ON parent.id = c.parent_id
    WHERE lower(trim(c.name)) = v_source
      AND c.parent_id IS NOT NULL
      AND c.status = 'active'
      AND parent.status = 'active'
    LIMIT 1;

    IF v_id IS NOT NULL THEN
      RETURN v_id;
    END IF;
  END IF;

  v_leaf := CASE
    WHEN v_name ~ '(kela patta tray)' THEN 'Kitchen Tools & Utensils'
    -- Specific personal-care subcategories first.
    WHEN v_name ~ '(shampoo|conditioner|hair oil|hair serum|hair styling|hair wax)' THEN 'Hair Care'
    WHEN v_name ~ '(toothpaste|tooth brush|toothbrush|mouthwash|dental floss|toothpick)' THEN 'Oral Care'
    WHEN v_name ~ '(face primer|makeup primer|nail paint|lipstick|kajal|foundation|concealer|mascara|eyeliner)' THEN 'Makeup & Cosmetics'
    WHEN v_name ~ '(face wash|facewash|facial cleanser|moisturizer|sunscreen|face scrub|skin care|face cream|toner|micellar|sheet mask|lip mask|retinol|niacinamide)' THEN 'Skin Care'
    WHEN v_name ~ '(deodorant|perfume|fragrance|eau de parfum|body spray)' THEN 'Deodorants & Fragrances'
    WHEN v_name ~ '(soap|bathing bar|bath bar|body wash|body lotion|handwash|hand wash|hand sanitizer|sanitizer|talc)' THEN 'Bath & Body Care'
    WHEN v_name ~ '(whisper|kotex|sanitary napkin|feminine hygiene)' THEN 'Feminine Hygiene'
    WHEN v_name ~ '(diaper|baby wipe|baby wipes|huggies|pampers)' THEN 'Diapers & Wipes'
    WHEN v_name ~ '(baby massage oil|baby skin|baby lotion|baby bath|dabur lal tail)' THEN 'Baby Bath & Skin Care'
    WHEN v_name ~ '(infant formula|baby food|baby cereal|nan pro)' THEN 'Baby Food & Formula'

    -- Household and cleaning: keep floor/surface and bathroom cleaners distinct.
    WHEN v_name ~ '(toilet cleaner|bathroom cleaner|harpic|flushmatic|domex)' THEN 'Toilet & Bathroom Cleaners'
    WHEN v_name ~ '(floor cleaner|surface cleaner|disinfectant|phenyl|tiles cleaner|colin|jhadu|broom|mop|scrub)' THEN 'Home & Surface Cleaners'
    WHEN v_name ~ '(detergent|washing powder|fabric conditioner|fabric softener|fabric whitener|stain remover|surf excel|rin |rin$|ujala|vanish|sunlight|matic liquid)' THEN 'Laundry & Detergents'
    WHEN v_name ~ '(dishwash|dish wash|dish soap|vim |vim$|maha bar|exo dish)' THEN 'Dishwash & Kitchen Cleaners'
    WHEN v_name ~ '(tissue|toilet roll|paper towel|napkin)' THEN 'Tissues & Paper Products'
    WHEN v_name ~ '(mosquito|insect repellent|goodknight|good knight|all out|maxo|mortein|hit insect)' THEN 'Insect Repellents'
    WHEN v_name ~ '(air freshener|room freshener|godrej aer)' THEN 'Air Fresheners'
    WHEN v_name ~ '(towel|bath mat|bathroom set)' THEN 'Bathroom Essentials'

    -- Food and beverages.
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
    WHEN v_name ~ '(noodle|pasta|vermicelli|instant soup|maggi)' THEN 'Instant Noodles & Pasta'
    WHEN v_name ~ '(mtr breakfast|breakfast mix|ready to eat|chapati)' THEN 'Ready-to-Cook Staples'
    WHEN v_name ~ '(masala|spice|turmeric|cumin|pepper|chilli powder|chili powder|haldi)' THEN 'Spices & Masalas'
    WHEN v_name ~ '(^|[^a-z])(atta|flour|maida|besan|sooji|suji|jowar|ragi)([^a-z]|$)' THEN 'Atta, Flour & Sooji'
    WHEN v_name ~ '(rice|poha)' THEN 'Rice & Rice Products'
    WHEN v_name ~ '(dal|pulses|lentil|rajma|chana)' THEN 'Dals, Pulses & Beans'
    WHEN v_name ~ '(salt|sugar|jaggery|sweetener)' THEN 'Salt, Sugar & Sweeteners'
    WHEN v_name ~ '(almond|cashew|kaju|pistachio|pista|raisin|walnut|peanut|dry fruit)' THEN 'Dry Fruits, Nuts & Seeds'
    WHEN v_name ~ '(pickle|chutney|ketchup|sauce|vinegar|mayonnaise|sandwich spread)' THEN 'Pickles, Chutneys & Condiments'
    WHEN v_name ~ '(ghee|butter)' THEN 'Butter & Ghee'
    WHEN v_name ~ 'cheese' THEN 'Cheese'
    WHEN v_name ~ '(paneer|tofu)' THEN 'Paneer & Tofu'
    WHEN v_name ~ '(curd|yogurt)' THEN 'Curd & Yogurt'
    WHEN v_name ~ '(milk|lassi|buttermilk)' THEN 'Milk & Milk Drinks'
    WHEN v_name ~ '(bread|bun|pav|cake|muffin|croissant|bakery)' THEN 'Bakery'
    WHEN v_name ~ '(egg)' THEN 'Dairy'

    -- Education, stationery and craft. Educational primer is checked before
    -- generic skincare/cosmetic "primer" rules above.
    WHEN v_name ~ '(ankalipi|textbook|story book|workbook|novel|school book|educational book)' THEN 'Books & Educational Material'
    WHEN v_name ~ '(notebook|pencil|eraser|compass box|stamp pad|answer sheet|stapler|file report|graph bk|sharpener|ruler|scale|pen |marker|stationery)' THEN 'Stationery'
    WHEN v_name ~ '(oil pastel|drawing brush|art brush|magic clay|fevi col|fevicol|glue|tempera colour|water colour|painting)' THEN 'Art & Craft Supplies'
    WHEN v_name ~ '(desk holder|office file|paper clip|punching|stapler)' THEN 'Office Supplies'

    -- Fashion and accessories.
    WHEN v_name ~ '(chappal|slipper|sandal|shoes|footwear)' THEN 'Footwear'
    WHEN v_name ~ '(t-shirt|shirt|half pant|pant$|trouser|plazo|leggings|socks|innerwear|apron)' THEN 'Clothing'
    WHEN v_name ~ '(ladies.*bag|bag$|backpack|handbag|travel bag)' THEN 'Bags & Accessories'

    -- Home, kitchen and utility goods.
    WHEN v_name ~ '(thali|plate|saucer|dinner set|pavbhaji dish|tawa|kadhai|pan$|bowl|tray|spoon|chamcha|peeler|chopper|masher|chalni|strainer|jug|sipper|shaker|thermos|toothpick)' THEN 'Kitchen Tools & Utensils'
    WHEN v_name ~ '(jar|container|dabba|basket|bucket|tub|dustbin|pouch|lunch box|storage box|caselox|water bottle|oil bottle)' THEN 'Food Storage & Containers'
    WHEN v_name ~ '(clock|photo frame|key stand|key holder|hanger|rack|mat|planter|flower pot|curtain|pillow|bajot|chair|table)' THEN 'Home Organization'
    WHEN v_name ~ '(hammer|drill|wrench|screw|bolt|hardware|gas cylinder troll?y|pincer|water hand pump|m seal|nailon dori|cutter mini)' THEN 'Hardware & Tools'
    WHEN v_name ~ '(light|lighter|battery|cell|charger|charging stand)' THEN 'Electrical Supplies'
    WHEN v_name ~ '(agarbatti|dhoop|pooja|aasan|gopal|diya|incense)' THEN 'Pooja & Festival Items'
    WHEN v_name ~ '(toy|doll|action figure|teddy|dumper|truck|ambulance|plastic cricket bat|cricket ball)' THEN 'Toys & Action Figures'
    WHEN v_name ~ '(board game|playing cards|chess|carrom)' THEN 'Board & Card Games'
    WHEN v_name ~ '(dog food|cat food|pet food|kibble)' THEN 'Pet Food & Treats'
    WHEN v_name ~ '(flower|bouquet|rose|garland)' THEN 'Pooja & Festival Items'
    ELSE NULL
  END;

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
