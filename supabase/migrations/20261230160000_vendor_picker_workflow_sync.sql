-- Synchronise Vendor & Picker order lifecycle (Model A: Vendor+Picker, Model B: Vendor-only fallback).
--
-- Key guarantees:
--   1. Idempotent, additive, preserves all existing order/task rows and RLS.
--   2. Atomic row-level locking (FOR UPDATE) prevents simultaneous claims or
--      conflicting item updates.
--   3. Completing all items (picked OR unavailable) AUTOMATICALLY transitions
--      orders.order_status to 'prepared' (Ready to Pack) — NEVER 'packed'.
--   4. Packing MUST be explicitly confirmed via confirm_order_packed(order_id),
--      which records whether a Picker or Vendor Owner confirmed it and assigns
--      an available online rider when one exists.
--   5. Vendors can obtain/use their owner worker row via ensure_vendor_owner_worker
--      so self-picking works cleanly without exposing the owner inside Picker pools.
--   6. Unavailable/out-of-stock item resolution is tracked with reason and role.
--
-- Dependencies:
--   - public.orders, public.order_items, public.order_item_picking_tasks
--   - public.vendors, public.vendor_workers, public.picker_profiles
--   - public.riders, public.rider_vendor_assignments, public.order_tracking

-- 1. Allow 'unavailable' task status + audit columns for resolution tracking.
ALTER TABLE public.order_item_picking_tasks
  ADD COLUMN IF NOT EXISTS resolution_note text;

ALTER TABLE public.order_item_picking_tasks
  ADD COLUMN IF NOT EXISTS resolved_by_role text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.order_item_picking_tasks'::regclass
      AND conname = 'order_item_picking_tasks_status_check'
  ) THEN
    ALTER TABLE public.order_item_picking_tasks
      DROP CONSTRAINT order_item_picking_tasks_status_check;
  END IF;

  ALTER TABLE public.order_item_picking_tasks
    ADD CONSTRAINT order_item_picking_tasks_status_check
    CHECK (status = ANY (ARRAY['assigned'::text, 'picked'::text, 'unavailable'::text]));

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.order_item_picking_tasks'::regclass
      AND conname = 'order_item_picking_tasks_resolved_by_role_check'
  ) THEN
    ALTER TABLE public.order_item_picking_tasks
      ADD CONSTRAINT order_item_picking_tasks_resolved_by_role_check
      CHECK (resolved_by_role IS NULL OR resolved_by_role = ANY (ARRAY['picker'::text, 'vendor'::text]));
  END IF;
END $$;

-- 2. Safely return (or create once) the vendor owner's vendor_workers record
--    so Vendor Fallback (Model B) uses the exact same atomic workflow as Pickers.
CREATE OR REPLACE FUNCTION public.ensure_vendor_owner_worker(p_vendor_id uuid)
RETURNS TABLE (
  id uuid,
  vendor_id uuid,
  auth_user_id uuid,
  worker_name text,
  status text,
  is_owner boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_vendor record;
  v_worker record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT v.id, v.auth_user_id, v.owner_name, v.shop_name
    INTO v_vendor
  FROM public.vendors v
  WHERE v.id = p_vendor_id
    AND v.auth_user_id = v_uid
  FOR UPDATE;

  IF v_vendor.id IS NULL THEN
    RAISE EXCEPTION 'Only the store owner can access the vendor fallback worker';
  END IF;

  SELECT w.id, w.vendor_id, w.auth_user_id, w.worker_name, w.status
    INTO v_worker
  FROM public.vendor_workers w
  WHERE w.vendor_id = v_vendor.id
    AND w.auth_user_id = v_uid
  ORDER BY (w.status = 'active') DESC, w.created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF v_worker.id IS NULL THEN
    INSERT INTO public.vendor_workers (vendor_id, auth_user_id, worker_name, status)
    VALUES (
      v_vendor.id,
      v_uid,
      COALESCE(NULLIF(TRIM(v_vendor.owner_name), ''), NULLIF(TRIM(v_vendor.shop_name), ''), 'Vendor'),
      'active'
    )
    RETURNING
      vendor_workers.id,
      vendor_workers.vendor_id,
      vendor_workers.auth_user_id,
      vendor_workers.worker_name,
      vendor_workers.status
      INTO v_worker;
  ELSIF v_worker.status <> 'active' THEN
    UPDATE public.vendor_workers
    SET status = 'active', updated_at = now()
    WHERE vendor_workers.id = v_worker.id
    RETURNING
      vendor_workers.id,
      vendor_workers.vendor_id,
      vendor_workers.auth_user_id,
      vendor_workers.worker_name,
      vendor_workers.status
      INTO v_worker;
  END IF;

  RETURN QUERY SELECT v_worker.id, v_worker.vendor_id, v_worker.auth_user_id, v_worker.worker_name, v_worker.status, true;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_vendor_owner_worker(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_vendor_owner_worker(uuid) TO authenticated;

-- 3. Tighten claim_picker_order so NO user (including vendor fallback) silently
--    steals an order that is actively claimed by another active user.
CREATE OR REPLACE FUNCTION public.claim_picker_order(p_order_id uuid, p_worker_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_worker record;
  v_order record;
  v_current_worker record;
  v_vendor_owner_auth_id uuid;
  v_has_progress boolean := false;
  v_is_vendor_owner boolean := false;
BEGIN
  SELECT w.id, w.vendor_id, w.auth_user_id, w.status
    INTO v_worker
  FROM public.vendor_workers w
  WHERE w.id = p_worker_id
    AND w.auth_user_id = (SELECT auth.uid())
    AND w.status = 'active'
  FOR UPDATE;

  IF v_worker.id IS NULL THEN
    RAISE EXCEPTION 'Active worker record not found for this session';
  END IF;

  SELECT o.id, o.vendor_id, o.order_status, o.picker_worker_id, o.picker_claimed_at
    INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_order.vendor_id <> v_worker.vendor_id THEN
    RAISE EXCEPTION 'This order belongs to another vendor';
  END IF;
  IF v_order.order_status NOT IN ('accepted', 'preparing') THEN
    RETURN false;
  END IF;

  SELECT v.auth_user_id INTO v_vendor_owner_auth_id
  FROM public.vendors v
  WHERE v.id = v_order.vendor_id;

  v_is_vendor_owner := (v_worker.auth_user_id = v_vendor_owner_auth_id);

  IF NOT v_is_vendor_owner AND EXISTS (
    SELECT 1
    FROM public.picker_profiles p
    WHERE p.auth_user_id = v_worker.auth_user_id
      AND p.application_status <> 'approved'
  ) THEN
    RAISE EXCEPTION 'Picker account is not approved';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.picker_profiles p
    WHERE p.auth_user_id = v_worker.auth_user_id
      AND p.created_by_vendor_id IS NOT NULL
      AND p.created_by_vendor_id IS DISTINCT FROM v_order.vendor_id
  ) THEN
    RAISE EXCEPTION 'Vendor-created Picker cannot claim another vendor''s order';
  END IF;

  PERFORM public.auto_assign_picker_tasks_for_order(p_order_id);

  IF v_order.picker_worker_id = v_worker.id THEN
    RETURN true;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.order_item_picking_tasks t
    JOIN public.order_items oi ON oi.id = t.order_item_id
    WHERE oi.order_id = p_order_id
      AND t.vendor_id = v_order.vendor_id
      AND t.status IN ('picked', 'unavailable')
  ) INTO v_has_progress;

  IF v_order.picker_worker_id IS NOT NULL
     AND v_order.picker_worker_id <> v_worker.id
  THEN
    SELECT w.id, w.auth_user_id, w.status
      INTO v_current_worker
    FROM public.vendor_workers w
    WHERE w.id = v_order.picker_worker_id;

    -- Never silently transfer an order with picking progress or held by an active worker.
    IF v_has_progress THEN
      RETURN false;
    END IF;
    IF v_current_worker.id IS NOT NULL AND v_current_worker.status = 'active' THEN
      RETURN false;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.order_item_picking_tasks t
    JOIN public.order_items oi ON oi.id = t.order_item_id
    JOIN public.vendor_workers w ON w.id = t.worker_id
    WHERE oi.order_id = p_order_id
      AND t.vendor_id = v_order.vendor_id
      AND t.status = 'assigned'
      AND t.worker_id IS NOT NULL
      AND t.worker_id <> v_worker.id
      AND w.status = 'active'
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.orders
  SET picker_worker_id = v_worker.id,
      picker_claimed_at = now(),
      updated_at = now()
  WHERE id = p_order_id
    AND vendor_id = v_order.vendor_id;

  UPDATE public.order_item_picking_tasks t
  SET worker_id = v_worker.id,
      assigned_at = COALESCE(t.assigned_at, now()),
      updated_at = now()
  FROM public.order_items oi
  WHERE oi.id = t.order_item_id
    AND oi.order_id = p_order_id
    AND t.vendor_id = v_order.vendor_id
    AND t.status = 'assigned';

  INSERT INTO public.order_tracking (order_id, status, remarks)
  VALUES (
    p_order_id,
    v_order.order_status,
    CASE
      WHEN v_is_vendor_owner THEN 'Vendor claimed order for self-picking'
      ELSE 'Picker claimed order for picking'
    END
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_picker_order(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_picker_order(uuid, uuid) TO authenticated;

-- 4. Helper (internal) to transition an order to 'prepared' automatically once
--    every line item is resolved ('picked' or 'unavailable'). NEVER marks 'packed'.
CREATE OR REPLACE FUNCTION public.try_mark_order_prepared(
  p_order_id uuid,
  p_actor_role text,
  p_actor_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_order record;
  v_total_items integer := 0;
  v_unresolved_items integer := 0;
BEGIN
  SELECT o.id, o.vendor_id, o.order_status
    INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF v_order.id IS NULL OR v_order.order_status NOT IN ('accepted', 'preparing') THEN
    RETURN false;
  END IF;

  SELECT count(*) INTO v_total_items
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id;

  IF v_total_items = 0 THEN
    RETURN false;
  END IF;

  SELECT count(*) INTO v_unresolved_items
  FROM public.order_items oi
  LEFT JOIN public.order_item_picking_tasks t
    ON t.order_item_id = oi.id AND t.vendor_id = v_order.vendor_id
  WHERE oi.order_id = p_order_id
    AND COALESCE(t.status, 'assigned') NOT IN ('picked', 'unavailable');

  IF v_unresolved_items > 0 THEN
    RETURN false;
  END IF;

  UPDATE public.orders
  SET order_status = 'prepared',
      updated_at = now()
  WHERE id = p_order_id
    AND order_status IN ('accepted', 'preparing');

  IF FOUND THEN
    INSERT INTO public.order_tracking (order_id, status, remarks)
    VALUES (
      p_order_id,
      'prepared',
      format(
        'Picking completed by %s (%s); ready for packing confirmation',
        CASE WHEN p_actor_role = 'vendor' THEN 'Vendor' ELSE 'Picker' END,
        COALESCE(NULLIF(TRIM(p_actor_name), ''), 'staff')
      )
    );
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.try_mark_order_prepared(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- 5. Update mark_picker_task_picked to record actor role and auto-transition to 'prepared'.
CREATE OR REPLACE FUNCTION public.mark_picker_task_picked(p_task_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_task record;
  v_order record;
  v_worker record;
  v_is_vendor_owner boolean := false;
  v_actor_role text;
  v_claimed boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT t.id, t.order_item_id, t.vendor_id, t.worker_id, t.status
    INTO v_task
  FROM public.order_item_picking_tasks t
  WHERE t.id = p_task_id
  FOR UPDATE;

  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Picking task not found';
  END IF;

  SELECT w.id, w.vendor_id, w.auth_user_id, w.worker_name
    INTO v_worker
  FROM public.vendor_workers w
  WHERE w.auth_user_id = v_uid
    AND w.vendor_id = v_task.vendor_id
    AND w.status = 'active'
  LIMIT 1
  FOR UPDATE;

  IF v_worker.id IS NULL THEN
    RAISE EXCEPTION 'Active worker record not found for this vendor';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.vendors v
    WHERE v.id = v_task.vendor_id
      AND v.auth_user_id = v_uid
  ) INTO v_is_vendor_owner;

  IF NOT v_is_vendor_owner AND EXISTS (
    SELECT 1
    FROM public.picker_profiles p
    WHERE p.auth_user_id = v_uid
      AND p.application_status <> 'approved'
  ) THEN
    RAISE EXCEPTION 'Picker account is not approved';
  END IF;

  v_actor_role := CASE WHEN v_is_vendor_owner THEN 'vendor' ELSE 'picker' END;

  IF v_task.status = 'picked' THEN
    PERFORM public.try_mark_order_prepared(
      (SELECT oi.order_id FROM public.order_items oi WHERE oi.id = v_task.order_item_id),
      v_actor_role,
      v_worker.worker_name
    );
    RETURN true;
  END IF;

  IF v_task.status <> 'assigned' THEN
    RETURN false;
  END IF;

  SELECT o.id, o.vendor_id, o.order_status, o.picker_worker_id
    INTO v_order
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE oi.id = v_task.order_item_id
  FOR UPDATE OF o;

  IF v_order.id IS NULL OR v_order.order_status NOT IN ('accepted', 'preparing') THEN
    RETURN false;
  END IF;

  IF v_order.picker_worker_id IS DISTINCT FROM v_worker.id THEN
    v_claimed := public.claim_picker_order(v_order.id, v_worker.id);
    IF NOT v_claimed THEN
      RETURN false;
    END IF;
  END IF;

  UPDATE public.order_item_picking_tasks
  SET status = 'picked',
      worker_id = v_worker.id,
      resolved_by_role = v_actor_role,
      picked_at = now(),
      updated_at = now()
  WHERE id = p_task_id
    AND vendor_id = v_worker.vendor_id
    AND status = 'assigned';

  IF FOUND THEN
    PERFORM public.try_mark_order_prepared(v_order.id, v_actor_role, v_worker.worker_name);
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_picker_task_picked(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_picker_task_picked(uuid) TO authenticated;

-- 6. Handle unavailable / out-of-stock items atomically with reason and role.
CREATE OR REPLACE FUNCTION public.resolve_picker_task_unavailable(
  p_task_id uuid,
  p_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_reason text := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  v_task record;
  v_order record;
  v_worker record;
  v_item_name text;
  v_is_vendor_owner boolean := false;
  v_actor_role text;
  v_claimed boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to mark an item unavailable';
  END IF;

  SELECT t.id, t.order_item_id, t.vendor_id, t.worker_id, t.status
    INTO v_task
  FROM public.order_item_picking_tasks t
  WHERE t.id = p_task_id
  FOR UPDATE;

  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'Picking task not found';
  END IF;

  SELECT w.id, w.vendor_id, w.auth_user_id, w.worker_name
    INTO v_worker
  FROM public.vendor_workers w
  WHERE w.auth_user_id = v_uid
    AND w.vendor_id = v_task.vendor_id
    AND w.status = 'active'
  LIMIT 1
  FOR UPDATE;

  IF v_worker.id IS NULL THEN
    RAISE EXCEPTION 'Active worker record not found for this vendor';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.vendors v
    WHERE v.id = v_task.vendor_id
      AND v.auth_user_id = v_uid
  ) INTO v_is_vendor_owner;

  IF NOT v_is_vendor_owner AND EXISTS (
    SELECT 1
    FROM public.picker_profiles p
    WHERE p.auth_user_id = v_uid
      AND p.application_status <> 'approved'
  ) THEN
    RAISE EXCEPTION 'Picker account is not approved';
  END IF;

  v_actor_role := CASE WHEN v_is_vendor_owner THEN 'vendor' ELSE 'picker' END;

  SELECT o.id, o.vendor_id, o.order_status, o.picker_worker_id, oi.product_name
    INTO v_order
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE oi.id = v_task.order_item_id
  FOR UPDATE OF o;

  IF v_order.id IS NULL OR v_order.order_status NOT IN ('accepted', 'preparing') THEN
    RETURN false;
  END IF;

  IF v_task.status = 'unavailable' THEN
    PERFORM public.try_mark_order_prepared(v_order.id, v_actor_role, v_worker.worker_name);
    RETURN true;
  END IF;

  IF v_task.status <> 'assigned' THEN
    RETURN false;
  END IF;

  IF v_order.picker_worker_id IS DISTINCT FROM v_worker.id THEN
    v_claimed := public.claim_picker_order(v_order.id, v_worker.id);
    IF NOT v_claimed THEN
      RETURN false;
    END IF;
  END IF;

  v_item_name := COALESCE(NULLIF(TRIM(v_order.product_name), ''), 'Item');

  UPDATE public.order_item_picking_tasks
  SET status = 'unavailable',
      worker_id = v_worker.id,
      resolution_note = LEFT(v_reason, 500),
      resolved_by_role = v_actor_role,
      picked_at = now(),
      updated_at = now()
  WHERE id = p_task_id
    AND vendor_id = v_worker.vendor_id
    AND status = 'assigned';

  IF FOUND THEN
    INSERT INTO public.order_tracking (order_id, status, remarks)
    VALUES (
      v_order.id,
      v_order.order_status,
      format(
        'Item "%s" marked unavailable by %s (%s): %s',
        v_item_name,
        CASE WHEN v_actor_role = 'vendor' THEN 'Vendor' ELSE 'Picker' END,
        COALESCE(NULLIF(TRIM(v_worker.worker_name), ''), 'staff'),
        LEFT(v_reason, 240)
      )
    );

    PERFORM public.try_mark_order_prepared(v_order.id, v_actor_role, v_worker.worker_name);
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_picker_task_unavailable(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_picker_task_unavailable(uuid, text) TO authenticated;

-- 7. Explicit packing confirmation RPC callable by the assigned active Picker
--    OR the owning Vendor (only when every item is already picked/unavailable).
--    Automatically assigns an online assigned rider when available without
--    exposing rider tables to Pickers.
CREATE OR REPLACE FUNCTION public.confirm_order_packed(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_order record;
  v_worker record;
  v_is_vendor_owner boolean := false;
  v_actor_name text;
  v_actor_role text;
  v_total_items integer := 0;
  v_unresolved_items integer := 0;
  v_assigned_rider_id uuid := NULL;
  v_has_active_picker_claim boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT o.id, o.vendor_id, o.order_status, o.picker_worker_id, o.rider_id
    INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF v_order.id IS NULL THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.vendors v
    WHERE v.id = v_order.vendor_id
      AND v.auth_user_id = v_uid
  ) INTO v_is_vendor_owner;

  SELECT w.id, w.worker_name, w.auth_user_id
    INTO v_worker
  FROM public.vendor_workers w
  WHERE w.vendor_id = v_order.vendor_id
    AND w.auth_user_id = v_uid
    AND w.status = 'active'
  LIMIT 1;

  IF NOT v_is_vendor_owner AND v_worker.id IS NULL THEN
    RAISE EXCEPTION 'You are not authorized to pack this order';
  END IF;

  IF v_order.order_status = 'packed' THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_packed', true,
      'rider_assigned', (v_order.rider_id IS NOT NULL),
      'rider_id', v_order.rider_id
    );
  END IF;

  IF v_order.order_status NOT IN ('accepted', 'preparing', 'prepared') THEN
    RAISE EXCEPTION 'Order in status "%" cannot be marked packed', v_order.order_status;
  END IF;

  -- Prevent a picker who did not claim the order from packing another picker's order.
  IF NOT v_is_vendor_owner AND v_order.picker_worker_id IS DISTINCT FROM v_worker.id THEN
    RAISE EXCEPTION 'Only the assigned Picker or store owner can confirm packing for this order';
  END IF;

  -- If the vendor tries to pack while an active external picker still has
  -- unresolved tasks, block silent override.
  SELECT EXISTS (
    SELECT 1
    FROM public.vendor_workers w
    JOIN public.vendors v ON v.id = w.vendor_id
    WHERE w.id = v_order.picker_worker_id
      AND w.status = 'active'
      AND w.auth_user_id IS DISTINCT FROM v.auth_user_id
  ) INTO v_has_active_picker_claim;

  SELECT count(*) INTO v_total_items
  FROM public.order_items oi
  WHERE oi.order_id = p_order_id;

  IF v_total_items = 0 THEN
    RAISE EXCEPTION 'Order has no items to pack';
  END IF;

  SELECT count(*) INTO v_unresolved_items
  FROM public.order_items oi
  LEFT JOIN public.order_item_picking_tasks t
    ON t.order_item_id = oi.id AND t.vendor_id = v_order.vendor_id
  WHERE oi.order_id = p_order_id
    AND COALESCE(t.status, 'assigned') NOT IN ('picked', 'unavailable');

  IF v_unresolved_items > 0 THEN
    IF v_is_vendor_owner AND v_has_active_picker_claim THEN
      RAISE EXCEPTION '% item(s) are still being picked by the assigned Picker', v_unresolved_items;
    END IF;
    RAISE EXCEPTION 'Complete picking (or mark unavailable) for all % remaining item(s) before confirming packing', v_unresolved_items;
  END IF;

  v_actor_role := CASE WHEN v_is_vendor_owner THEN 'vendor' ELSE 'picker' END;
  v_actor_name := COALESCE(NULLIF(TRIM(v_worker.worker_name), ''), CASE WHEN v_is_vendor_owner THEN 'Store Owner' ELSE 'Picker' END);

  -- Keep existing rider if already assigned; otherwise assign an available active rider linked to this vendor.
  v_assigned_rider_id := v_order.rider_id;
  IF v_assigned_rider_id IS NULL THEN
    SELECT r.id INTO v_assigned_rider_id
    FROM public.rider_vendor_assignments rva
    JOIN public.riders r ON r.id = rva.rider_id
    WHERE rva.vendor_id = v_order.vendor_id
      AND LOWER(COALESCE(r.status, '')) = 'active'
      AND LOWER(COALESCE(r.availability_status, '')) = 'available'
    ORDER BY rva.created_at ASC
    LIMIT 1;
  END IF;

  UPDATE public.orders
  SET order_status = 'packed',
      rider_id = v_assigned_rider_id,
      updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.order_tracking (order_id, status, remarks)
  VALUES (
    p_order_id,
    'packed',
    format(
      'Order packed and confirmed by %s (%s). %s',
      CASE WHEN v_actor_role = 'vendor' THEN 'Vendor' ELSE 'Picker' END,
      v_actor_name,
      CASE
        WHEN v_assigned_rider_id IS NOT NULL THEN 'Assigned to an available delivery partner.'
        ELSE 'Awaiting an available assigned delivery partner.'
      END
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'already_packed', false,
    'packed_by_role', v_actor_role,
    'rider_assigned', (v_assigned_rider_id IS NOT NULL),
    'rider_id', v_assigned_rider_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_order_packed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_order_packed(uuid) TO authenticated;
