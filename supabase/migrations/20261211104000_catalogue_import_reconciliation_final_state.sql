CREATE OR REPLACE FUNCTION public.rivocity_resolve_leaf_category(p_product_name text, p_source_category text DEFAULT NULL::text)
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
  WHERE lower(trim(c.name)) = v_source AND c.parent_id IS NOT NULL AND c.status='active';
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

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
    WHEN v_name ~ '(juice|fruit drink|mango drink)' THEN 'Fruit Juices & Drinks'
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
      CASE WHEN v_name ~ '(ghee|butter)' THEN 'Butter & Ghee' WHEN v_name ~ 'cheese' THEN 'Cheese'
           WHEN v_name ~ '(paneer|tofu)' THEN 'Paneer & Tofu' WHEN v_name ~ '(curd|yogurt)' THEN 'Curd & Yogurt' ELSE 'Milk & Milk Drinks' END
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
    WHEN v_name ~ '(medicine|tablet|capsule|syrup|medical)' THEN 'Medical'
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

  IF v_leaf IS NULL THEN RETURN NULL; END IF;
  SELECT c.id INTO v_id
  FROM public.product_categories c
  JOIN public.product_categories p ON p.id=c.parent_id
  WHERE lower(trim(c.name))=lower(trim(v_leaf)) AND c.parent_id IS NOT NULL
    AND c.status='active' AND p.status='active';
  RETURN v_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.import_vendor_product(p_product jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_vendor_id uuid;
  v_source_name text;
  v_brand text;
  v_pack text;
  v_unit text;
  v_variant text;
  v_packaging text;
  v_barcode text;
  v_decision text;
  v_match_id uuid;
  v_match_method text;
  v_category_id uuid;
  v_source_category text;
  v_new_id uuid;
  v_canonical_name text;
  v_result jsonb;
  v_master public.universal_products%ROWTYPE;
BEGIN
  SELECT id INTO v_vendor_id
  FROM public.vendors
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF v_vendor_id IS NULL THEN
    RAISE EXCEPTION 'Authenticated user is not linked to a vendor';
  END IF;

  v_source_name := coalesce(nullif(trim(p_product->>'sourceName'), ''), nullif(trim(p_product->>'name'), ''));
  v_brand := nullif(trim(p_product->>'brand'), '');
  v_pack := nullif(trim(coalesce(p_product->>'packSize', p_product->>'weight')), '');
  v_unit := nullif(trim(p_product->>'unit'), '');
  v_variant := nullif(trim(p_product->>'productVariant'), '');
  v_packaging := nullif(trim(p_product->>'packagingType'), '');
  v_barcode := nullif(trim(p_product->>'barcode'), '');

  IF v_source_name IS NULL THEN
    RAISE EXCEPTION 'Product name is required';
  END IF;

  IF nullif(trim(p_product->>'catalogProductId'), '') IS NOT NULL THEN
    v_result := public.import_vendor_product_matched(p_product);
  ELSE
    IF coalesce((p_product->>'createCatalogueProduct')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'A verified catalogue match or explicit new-product decision is required';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(
      concat_ws('|', lower(coalesce(v_brand, '')), public.rivocity_normalize_pack(v_pack),
        public.rivocity_normalize_uom(v_unit),
        public.rivocity_normalize_product_name(v_variant),
        public.rivocity_normalize_product_name(v_packaging)), 0
    ));

    SELECT c.decision, c.universal_product_id, c.match_method
      INTO v_decision, v_match_id, v_match_method
    FROM public.classify_vendor_import_master(
      v_source_name, v_brand, v_pack, v_unit, v_variant, v_barcode, v_packaging
    ) c
    LIMIT 1;

    IF v_decision = 'match' AND v_match_id IS NOT NULL THEN
      v_result := public.import_vendor_product_matched(
        p_product || jsonb_build_object('catalogProductId', v_match_id::text)
      );
    ELSIF v_decision = 'new'
       OR (v_decision = 'review' AND v_brand IS NOT NULL AND v_pack IS NOT NULL AND v_barcode IS NULL) THEN
      v_category_id := NULL;
      v_source_category := NULL;
      IF coalesce(p_product->>'categoryId', '') ~* '^[0-9a-f-]{36}$' THEN
        BEGIN
          SELECT c.name INTO v_source_category
          FROM public.product_categories c
          WHERE c.id = (p_product->>'categoryId')::uuid;

          SELECT c.id INTO v_category_id
          FROM public.product_categories c
          JOIN public.product_categories parent ON parent.id = c.parent_id
          WHERE c.id = (p_product->>'categoryId')::uuid
            AND c.parent_id IS NOT NULL
            AND c.status = 'active'
            AND parent.status = 'active';
        EXCEPTION WHEN invalid_text_representation THEN
          v_category_id := NULL;
          v_source_category := NULL;
        END;
      END IF;

      IF v_category_id IS NULL THEN
        v_category_id := public.rivocity_resolve_leaf_category(v_source_name, v_source_category);
      END IF;

      IF v_category_id IS NULL THEN
        RAISE EXCEPTION 'Cannot create a shared catalogue product without an active leaf category. Select a product category or correct the product name so Rivo can classify it.';
      END IF;

      v_canonical_name := v_source_name;

      INSERT INTO public.universal_products (
        name, brand, category_id, barcode, manufacturer, unit, weight,
        image_url, status, created_at, updated_at, mrp, product_variant,
        pack_size, verification_status, data_review_status, packaging_type
      ) VALUES (
        v_canonical_name, v_brand, v_category_id, v_barcode,
        nullif(trim(p_product->>'manufacturer'), ''), v_unit,
        coalesce(nullif(trim(p_product->>'weight'), ''), v_pack),
        NULL, 'active', now(), now(),
        nullif(p_product->>'mrp', '')::numeric, v_variant,
        v_pack, 'pending',
        CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'pending' END,
        v_packaging
      )
      RETURNING id INTO v_new_id;

      v_result := public.import_vendor_product_matched(
        p_product || jsonb_build_object(
          'catalogProductId', v_new_id::text,
          'name', v_canonical_name,
          'sourceName', v_source_name,
          'catalogueDecision', CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'new' END
        )
      );

      v_result := v_result || jsonb_build_object(
        'created_catalogue_product', true,
        'catalogue_decision', CASE WHEN v_decision = 'review' THEN 'system_pending' ELSE 'new' END
      );
    ELSIF v_decision = 'review' THEN
      RAISE EXCEPTION 'Product identity is incomplete or barcode-conflicted. Add a brand and pack size, or correct the barcode before import.';
    ELSE
      RAISE EXCEPTION 'Could not classify product for catalogue import. Reprocess the row';
    END IF;
  END IF;

  IF v_result ? 'universal_product_id' THEN
    SELECT * INTO v_master
    FROM public.universal_products
    WHERE id = (v_result->>'universal_product_id')::uuid;

    IF FOUND
       AND public.rivocity_normalize_product_name(v_source_name)
           <> public.rivocity_normalize_product_name(v_master.name) THEN
      INSERT INTO public.universal_product_aliases (
        universal_product_id, alias, alias_name, normalized_alias,
        brand_normalized, pack_normalized, unit_normalized,
        variant_normalized, packaging_normalized, source
      )
      SELECT
        v_master.id, v_source_name, v_source_name,
        public.rivocity_normalize_product_name(v_source_name),
        lower(trim(coalesce(v_master.brand, ''))),
        public.rivocity_normalize_pack(coalesce(v_master.weight, v_master.pack_size, '')),
        public.rivocity_normalize_uom(v_master.unit),
        public.rivocity_normalize_product_name(v_master.product_variant),
        public.rivocity_normalize_product_name(v_master.packaging_type),
        'vendor_import'
      WHERE NOT EXISTS (
        SELECT 1 FROM public.universal_product_aliases a
        WHERE a.universal_product_id = v_master.id
          AND a.normalized_alias = public.rivocity_normalize_product_name(v_source_name)
      )
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  RETURN v_result;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.admin_import_universal_catalogue_batch(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_row jsonb;
  v_idx integer := 0;
  v_name text;
  v_brand text;
  v_status text;
  v_barcode text;
  v_pack text;
  v_unit text;
  v_variant text;
  v_packaging text;
  v_category_id uuid;
  v_existing public.universal_products%ROWTYPE;
  v_new_id uuid;
  v_action text;
  v_results jsonb := '[]'::jsonb;
  v_created integer := 0;
  v_existing_count integer := 0;
  v_review integer := 0;
  v_fingerprint text;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.admin_users au
    WHERE au.auth_user_id = auth.uid() AND au.is_active = true
  ) THEN
    RAISE EXCEPTION 'Active admin access required';
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'p_rows must be a JSON array';
  END IF;

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) AS rows(value)
  LOOP
    v_idx := v_idx + 1;
    v_name := nullif(trim(v_row->>'name'),'');
    IF v_name IS NULL THEN
      v_results := v_results || jsonb_build_array(jsonb_build_object('source_index',v_idx-1,'action','needs_review','reason','Product name is required'));
      v_review := v_review + 1;
      CONTINUE;
    END IF;
    v_brand := nullif(trim(v_row->>'brand'),'');
    v_status := coalesce(nullif(trim(v_row->>'status'),''),'active');
    IF v_status NOT IN ('active','inactive','archived') THEN v_status := 'active'; END IF;
    v_barcode := nullif(regexp_replace(coalesce(v_row->>'barcode',''),'[[:space:]]+','','g'),'');
    v_pack := nullif(trim(coalesce(v_row->>'pack_size',v_row->>'weight')),'');
    v_unit := nullif(trim(v_row->>'unit'),'');
    v_variant := nullif(trim(v_row->>'product_variant'),'');
    v_packaging := nullif(trim(v_row->>'packaging_type'),'');
    v_category_id := NULL;
    BEGIN
      IF nullif(trim(v_row->>'category_id'),'') IS NOT NULL THEN
        v_category_id := (v_row->>'category_id')::uuid;
      END IF;
    EXCEPTION WHEN invalid_text_representation THEN
      v_category_id := NULL;
    END;
    IF v_category_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.product_categories c
      JOIN public.product_categories p ON p.id=c.parent_id
      WHERE c.id=v_category_id AND c.parent_id IS NOT NULL AND c.status='active' AND p.status='active'
    ) THEN
      v_category_id := NULL;
    END IF;

    -- If the caller did not supply a valid leaf ID, infer only when a deterministic rule exists.
    IF v_category_id IS NULL THEN
      v_category_id := public.rivocity_resolve_leaf_category(
        v_name,
        nullif(trim(v_row->>'category'),'')
      );
    END IF;

    v_fingerprint := md5(concat_ws('|',
      public.rivocity_normalize_product_name(v_name),
      lower(coalesce(v_brand,'')),
      public.rivocity_normalize_pack(v_pack),
      public.rivocity_normalize_uom(v_unit),
      public.rivocity_normalize_product_name(v_variant),
      public.rivocity_normalize_product_name(v_packaging)
    ));
    PERFORM pg_advisory_xact_lock(hashtextextended(v_fingerprint,0));

    v_existing := NULL;
    IF v_barcode IS NOT NULL THEN
      SELECT * INTO v_existing
      FROM public.universal_products up
      WHERE regexp_replace(coalesce(up.barcode,''),'[[:space:]]+','','g') = v_barcode
      ORDER BY up.created_at ASC NULLS LAST, up.id
      LIMIT 1;
      IF FOUND AND (
        public.rivocity_normalize_product_name(v_existing.name) <> public.rivocity_normalize_product_name(v_name)
        OR lower(coalesce(v_existing.brand,'')) <> lower(coalesce(v_brand,''))
        OR public.rivocity_normalize_pack(coalesce(v_existing.pack_size,v_existing.weight,'')) <> public.rivocity_normalize_pack(v_pack)
        OR public.rivocity_normalize_uom(v_existing.unit) <> public.rivocity_normalize_uom(v_unit)
        OR public.rivocity_normalize_product_name(v_existing.product_variant) <> public.rivocity_normalize_product_name(v_variant)
        OR public.rivocity_normalize_product_name(v_existing.packaging_type) <> public.rivocity_normalize_product_name(v_packaging)
      ) THEN
        v_results := v_results || jsonb_build_array(jsonb_build_object('source_index',v_idx-1,'action','needs_review','reason','Barcode already belongs to a different product identity'));
        v_review := v_review + 1;
        CONTINUE;
      END IF;
    END IF;

    IF v_existing.id IS NULL THEN
      SELECT * INTO v_existing
      FROM public.universal_products up
      WHERE public.rivocity_normalize_product_name(up.name) = public.rivocity_normalize_product_name(v_name)
        AND lower(coalesce(up.brand,'')) = lower(coalesce(v_brand,''))
        AND public.rivocity_normalize_pack(coalesce(up.pack_size,up.weight,'')) = public.rivocity_normalize_pack(v_pack)
        AND public.rivocity_normalize_uom(up.unit) = public.rivocity_normalize_uom(v_unit)
        AND public.rivocity_normalize_product_name(up.product_variant) = public.rivocity_normalize_product_name(v_variant)
        AND public.rivocity_normalize_product_name(up.packaging_type) = public.rivocity_normalize_product_name(v_packaging)
      ORDER BY up.created_at ASC NULLS LAST, up.id
      LIMIT 1;
    END IF;

    IF v_existing.id IS NOT NULL THEN
      UPDATE public.universal_products up
      SET category_id = coalesce(up.category_id,v_category_id),
          manufacturer = coalesce(up.manufacturer,nullif(trim(v_row->>'manufacturer'),'')),
          description = coalesce(up.description,nullif(trim(v_row->>'description'),'')),
          updated_at = now()
      WHERE up.id = v_existing.id;
      v_action := 'existing';
      v_existing_count := v_existing_count + 1;
      v_new_id := v_existing.id;
    ELSE
      INSERT INTO public.universal_products(
        name,brand,category_id,barcode,manufacturer,weight,unit,description,
        product_variant,packaging_type,pack_size,status,data_review_status,data_review_note
      ) VALUES (
        v_name,v_brand,v_category_id,v_barcode,
        nullif(trim(v_row->>'manufacturer'),''),
        v_pack,v_unit,nullif(trim(v_row->>'description'),''),
        v_variant,v_packaging,v_pack,v_status,
        CASE WHEN v_category_id IS NULL THEN 'needs_review' ELSE NULL END,
        CASE WHEN v_category_id IS NULL THEN 'Category could not be resolved to an active leaf category during admin import.' ELSE NULL END
      ) RETURNING id INTO v_new_id;
      IF v_category_id IS NULL THEN
        v_action := 'needs_review';
        v_review := v_review + 1;
      ELSE
        v_action := 'created';
        v_created := v_created + 1;
      END IF;
    END IF;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'source_index',v_idx-1,'action',v_action,'product_id',v_new_id,
      'name',v_name,'brand',v_brand,'category_id',v_category_id
    ));
  END LOOP;

  RETURN jsonb_build_object('created',v_created,'existing',v_existing_count,'needs_review',v_review,'results',v_results);
END;
$function$
;




UPDATE public.universal_product_families f
SET category_id=public.rivocity_resolve_leaf_category(f.name,(
  SELECT c.name FROM public.universal_product_family_members m
  JOIN public.universal_products up ON up.id=m.source_universal_product_id
  JOIN public.product_categories c ON c.id=up.category_id
  WHERE m.family_id=f.id ORDER BY (c.parent_id IS NOT NULL) DESC LIMIT 1
)),updated_at=now()
WHERE (f.category_id IS NULL OR EXISTS(SELECT 1 FROM public.product_categories c WHERE c.id=f.category_id AND c.parent_id IS NULL))
  AND public.rivocity_resolve_leaf_category(f.name,(
    SELECT sc.name FROM public.universal_product_family_members m
    JOIN public.universal_products up ON up.id=m.source_universal_product_id
    JOIN public.product_categories sc ON sc.id=up.category_id
    WHERE m.family_id=f.id ORDER BY (sc.parent_id IS NOT NULL) DESC LIMIT 1
  )) IS NOT NULL;

UPDATE public.universal_product_families f
SET category_id=(SELECT c.id FROM public.product_categories c WHERE c.name='Skin Care' AND c.parent_id IS NOT NULL LIMIT 1),updated_at=now()
WHERE f.category_id IS NULL AND lower(coalesce(f.brand,''))='simple';

UPDATE public.universal_products up
SET category_id=f.category_id,updated_at=now()
FROM public.universal_product_family_members m
JOIN public.universal_product_families f ON f.id=m.family_id
WHERE m.source_universal_product_id=up.id AND f.category_id IS NOT NULL AND up.category_id IS NULL;


-- Repair legacy source rows assigned directly to a department, never to a parent category.
UPDATE public.universal_products up
SET category_id=public.rivocity_resolve_leaf_category(up.name,c.name),updated_at=now()
FROM public.product_categories c
WHERE c.id=up.category_id AND c.parent_id IS NULL
  AND public.rivocity_resolve_leaf_category(up.name,c.name) IS NOT NULL;

-- Repair missing source categories where product-name inference is sufficiently specific.
UPDATE public.universal_products up
SET category_id=public.rivocity_resolve_leaf_category(up.name,NULL),updated_at=now()
WHERE up.category_id IS NULL
  AND public.rivocity_resolve_leaf_category(up.name,NULL) IS NOT NULL;

REVOKE ALL ON FUNCTION public.admin_import_universal_catalogue_batch(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_import_universal_catalogue_batch(jsonb) TO authenticated;
