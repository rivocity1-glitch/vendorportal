-- Atomic customer checkout across one or more vendors.
-- The function validates the authenticated customer, delivery address and
-- ownership of every vendor product before writing any order rows.
-- RLS policies are intentionally not changed by this migration.

CREATE OR REPLACE FUNCTION public.create_multi_vendor_orders(p_orders jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_auth_user_id uuid := auth.uid();
  v_customer_id uuid;
  v_order jsonb;
  v_order_data jsonb;
  v_vendor_id uuid;
  v_address_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_items_total numeric;
  v_subtotal numeric;
  v_delivery_fee numeric;
  v_platform_fee numeric;
  v_total_amount numeric;
  v_item_count integer;
  v_owned_item_count integer;
  v_summaries jsonb := '[]'::jsonb;
BEGIN
  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to place an order';
  END IF;

  IF jsonb_typeof(p_orders) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_orders) = 0 THEN
    RAISE EXCEPTION 'At least one vendor order is required';
  END IF;

  IF jsonb_array_length(p_orders) > 20 THEN
    RAISE EXCEPTION 'A checkout cannot contain more than 20 vendor orders';
  END IF;

  SELECT id INTO v_customer_id
  FROM public.customers
  WHERE auth_user_id = v_auth_user_id
  LIMIT 1;

  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'Customer profile was not found for the authenticated user';
  END IF;

  FOR v_order IN SELECT value FROM jsonb_array_elements(p_orders) AS entries(value)
  LOOP
    v_order_data := v_order->'order';
    IF jsonb_typeof(v_order_data) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_order->'items') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_order->'items') = 0 THEN
      RAISE EXCEPTION 'Each vendor order must include order details and at least one item';
    END IF;

    v_vendor_id := nullif(v_order_data->>'vendor_id', '')::uuid;
    v_address_id := nullif(v_order_data->>'customer_address_id', '')::uuid;
    v_order_number := nullif(trim(v_order_data->>'order_number'), '');

    IF v_vendor_id IS NULL OR v_address_id IS NULL OR v_order_number IS NULL THEN
      RAISE EXCEPTION 'Vendor, delivery address and order number are required';
    END IF;

    IF nullif(v_order_data->>'customer_id', '')::uuid IS DISTINCT FROM v_customer_id
       OR nullif(v_order_data->>'customer_auth_id', '')::uuid IS DISTINCT FROM v_auth_user_id THEN
      RAISE EXCEPTION 'Order customer does not match the authenticated customer';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.customer_addresses
      WHERE id = v_address_id AND customer_id = v_customer_id
    ) THEN
      RAISE EXCEPTION 'Delivery address does not belong to this customer';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.vendors WHERE id = v_vendor_id) THEN
      RAISE EXCEPTION 'Vendor was not found';
    END IF;

    SELECT count(*) INTO v_item_count
    FROM jsonb_to_recordset(v_order->'items') AS item(product_id uuid);

    SELECT count(*) INTO v_owned_item_count
    FROM jsonb_to_recordset(v_order->'items') AS item(product_id uuid)
    JOIN public.products p ON p.id = item.product_id AND p.vendor_id = v_vendor_id;

    IF v_item_count = 0 OR v_item_count <> v_owned_item_count THEN
      RAISE EXCEPTION 'One or more order items do not belong to the selected vendor';
    END IF;

    SELECT coalesce(sum(item.total_price), 0)
    INTO v_items_total
    FROM jsonb_to_recordset(v_order->'items') AS item(total_price numeric);

    v_subtotal := coalesce(nullif(v_order_data->>'subtotal', '')::numeric, 0);
    v_delivery_fee := coalesce(nullif(v_order_data->>'delivery_fee', '')::numeric, 0);
    v_platform_fee := coalesce(nullif(v_order_data->>'platform_fee', '')::numeric, 0);
    v_total_amount := coalesce(nullif(v_order_data->>'total_amount', '')::numeric, 0);

    IF abs(v_items_total - v_subtotal) > 0.02 THEN
      RAISE EXCEPTION 'Order subtotal does not match the item totals';
    END IF;

    IF abs((v_subtotal + v_delivery_fee + v_platform_fee) - v_total_amount) > 0.02 THEN
      RAISE EXCEPTION 'Order total does not match its subtotal and fees';
    END IF;

    INSERT INTO public.orders (
      order_number, customer_id, customer_auth_id, customer_address_id, vendor_id,
      subtotal, delivery_fee, platform_fee, total_amount, payment_status, order_status,
      payment_method, delivery_code, delivery_distance_km, actual_distance_km,
      chargeable_distance_km, rider_earning, rivo_delivery_margin, vendor_commission,
      vendor_earning, settled_vendor, settled_rider
    )
    VALUES (
      v_order_number, v_customer_id, v_auth_user_id, v_address_id, v_vendor_id,
      v_subtotal, v_delivery_fee, v_platform_fee, v_total_amount, 'pending', 'pending',
      'COD', nullif(v_order_data->>'delivery_code', ''),
      nullif(v_order_data->>'delivery_distance_km', '')::numeric,
      nullif(v_order_data->>'actual_distance_km', '')::numeric,
      nullif(v_order_data->>'chargeable_distance_km', '')::integer,
      coalesce(nullif(v_order_data->>'rider_earning', '')::numeric, 0),
      coalesce(nullif(v_order_data->>'rivo_delivery_margin', '')::numeric, 0),
      coalesce(nullif(v_order_data->>'vendor_commission', '')::numeric, 0),
      coalesce(nullif(v_order_data->>'vendor_earning', '')::numeric, 0),
      false, false
    )
    RETURNING id, order_number INTO v_order_id, v_order_number;

    INSERT INTO public.order_items (
      order_id, product_id, quantity, loose_quantity, quantity_unit,
      unit_price, total_price, product_name, gst_rate, taxable_value,
      gst_amount, cgst_amount, sgst_amount, igst_amount, hsn_code
    )
    SELECT
      v_order_id, item.product_id, item.quantity, item.loose_quantity, item.quantity_unit,
      item.unit_price, item.total_price, item.product_name, coalesce(item.gst_rate, 0),
      coalesce(item.taxable_value, 0), coalesce(item.gst_amount, 0),
      coalesce(item.cgst_amount, 0), coalesce(item.sgst_amount, 0),
      coalesce(item.igst_amount, 0), item.hsn_code
    FROM jsonb_to_recordset(v_order->'items') AS item(
      product_id uuid, quantity integer, loose_quantity numeric, quantity_unit text,
      unit_price numeric, total_price numeric, product_name text, gst_rate numeric,
      taxable_value numeric, gst_amount numeric, cgst_amount numeric,
      sgst_amount numeric, igst_amount numeric, hsn_code text
    );

    INSERT INTO public.payments (order_id, amount, payment_method, payment_status)
    VALUES (v_order_id, v_total_amount, 'COD', 'pending');

    v_summaries := v_summaries || jsonb_build_array(jsonb_build_object(
      'order_id', v_order_id,
      'order_number', v_order_number,
      'store_name', coalesce(nullif(v_order->>'store_name', ''), 'Partner Store'),
      'total_amount', v_total_amount,
      'otp', v_order_data->>'delivery_code'
    ));
  END LOOP;

  RETURN jsonb_build_object('orders', v_summaries);
END;
$function$;

REVOKE ALL ON FUNCTION public.create_multi_vendor_orders(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_multi_vendor_orders(jsonb) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_multi_vendor_orders(jsonb) TO authenticated;
