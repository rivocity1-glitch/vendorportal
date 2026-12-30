import { supabase } from "../lib/supabase";

export interface LaneWorker {
  id: string;
  worker_name: string;
  status: string;
  auth_user_id: string;
  is_owner?: boolean;
}
export interface LanePickingTask {
  id: string;
  order_item_id: string;
  vendor_id: string;
  worker_id: string | null;
  quantity: number;
  status: "assigned" | "picked" | "unavailable" | string;
  resolution_note?: string | null;
  resolved_by_role?: "picker" | "vendor" | null;
  assigned_at: string;
  picked_at: string | null;
}
export interface PickerCandidate {
  id: string;
  full_name: string;
  city: string;
  locality: string | null;
  latitude: number | null;
  longitude: number | null;
  availability_status: string;
  application_status: string;
  distanceKm: number | null;
}
export interface PickerVendorRequest {
  id: string;
  picker_id: string;
  vendor_id: string;
  status: string;
  requested_at: string;
  responded_at: string | null;
}

export async function getCurrentVendorId(): Promise<string | null> {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) return null;
  const { data, error } = await supabase
    .from("vendors")
    .select("id")
    .eq("auth_user_id", authData.user.id)
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

/**
 * External active Pickers only (vendor owner is kept out of Picker lists).
 */
export async function getLaneWorkers(vendorId: string): Promise<LaneWorker[]> {
  const { data: vendor, error: vendorError } = await supabase
    .from("vendors")
    .select("auth_user_id")
    .eq("id", vendorId)
    .maybeSingle();
  if (vendorError) throw vendorError;
  const ownerAuthUserId = vendor?.auth_user_id || null;
  let query = supabase
    .from("vendor_workers")
    .select("id,worker_name,status,auth_user_id")
    .eq("vendor_id", vendorId)
    .eq("status", "active")
    .order("worker_name");
  if (ownerAuthUserId) query = query.neq("auth_user_id", ownerAuthUserId);
  const { data, error } = await query;
  if (error) throw error;
  return ((data || []) as LaneWorker[]).sort((a, b) => a.worker_name.localeCompare(b.worker_name));
}

/**
 * Safely retrieves (or creates once) the owning Vendor's worker identity so
 * Model B (Vendor-only fallback picking & packing) uses the exact same atomic
 * workflow as external Pickers.
 */
export async function getVendorOwnerWorker(vendorId: string): Promise<LaneWorker> {
  const { data, error } = await supabase.rpc("ensure_vendor_owner_worker", {
    p_vendor_id: vendorId,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.id) {
    throw new Error("Unable to initialize the store owner picking record.");
  }
  return {
    id: row.id,
    vendor_id: row.vendor_id,
    auth_user_id: row.auth_user_id,
    worker_name: row.worker_name,
    status: row.status,
    is_owner: true,
  } as LaneWorker;
}

export async function removeLaneWorker(workerId: string, vendorId: string) {
  const { data: worker, error: we } = await supabase
    .from("vendor_workers")
    .select("auth_user_id")
    .eq("id", workerId)
    .eq("vendor_id", vendorId)
    .maybeSingle();
  if (we) throw we;
  const { error } = await supabase
    .from("vendor_workers")
    .update({ status: "inactive", updated_at: new Date().toISOString() })
    .eq("id", workerId)
    .eq("vendor_id", vendorId);
  if (error) throw error;
}

export async function getLanePickingTasks(
  vendorId: string,
  orderItemIds: string[]
): Promise<LanePickingTask[]> {
  if (!orderItemIds.length) return [];
  const { data, error } = await supabase
    .from("order_item_picking_tasks")
    .select(
      "id,order_item_id,vendor_id,worker_id,quantity,status,resolution_note,resolved_by_role,assigned_at,picked_at"
    )
    .eq("vendor_id", vendorId)
    .in("order_item_id", orderItemIds);
  if (error) throw error;
  return (data || []) as LanePickingTask[];
}

export async function resolveTaskUnavailable(
  taskId: string,
  reason: string
): Promise<boolean> {
  const { data, error } = await supabase.rpc("resolve_picker_task_unavailable", {
    p_task_id: taskId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data === true;
}

export async function confirmOrderPacked(orderId: string): Promise<{
  success: boolean;
  already_packed?: boolean;
  packed_by_role?: string;
  rider_assigned?: boolean;
  rider_id?: string | null;
}> {
  const { data, error } = await supabase.rpc("confirm_order_packed", {
    p_order_id: orderId,
  });
  if (error) throw error;
  return (data || { success: true }) as any;
}

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const r = 6371;
  const dLat = (bLat - aLat) * (Math.PI / 180);
  const dLng = (bLng - aLng) * (Math.PI / 180);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * (Math.PI / 180)) *
      Math.cos(bLat * (Math.PI / 180)) *
      Math.sin(dLng / 2) ** 2;
  return r * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export async function getPickerCandidates(vendorId: string): Promise<PickerCandidate[]> {
  const { data: vendor, error: ve } = await supabase
    .from("vendor_profiles")
    .select("latitude,longitude")
    .eq("vendor_id", vendorId)
    .maybeSingle();
  if (ve) throw ve;
  const { data, error } = await supabase
    .from("picker_profiles")
    .select(
      "id,full_name,city,locality,latitude,longitude,availability_status,application_status"
    )
    .eq("application_status", "approved")
    .eq("availability_status", "available")
    .is("created_by_vendor_id", null)
    .order("full_name");
  if (error) throw error;
  const lat = vendor?.latitude ?? null;
  const lng = vendor?.longitude ?? null;
  return (data || [])
    .map((p: any) => ({
      ...p,
      distanceKm:
        lat !== null && lng !== null && p.latitude !== null && p.longitude !== null
          ? distanceKm(lat, lng, p.latitude, p.longitude)
          : null,
    }))
    .sort((a: any, b: any) => (a.distanceKm ?? 999999) - (b.distanceKm ?? 999999)) as PickerCandidate[];
}

export async function getPickerRequests(vendorId: string): Promise<PickerVendorRequest[]> {
  const { data, error } = await supabase
    .from("picker_vendor_requests")
    .select("id,picker_id,vendor_id,status,requested_at,responded_at")
    .eq("vendor_id", vendorId)
    .order("requested_at", { ascending: false });
  if (error) throw error;
  return (data || []) as PickerVendorRequest[];
}

export async function requestPicker(
  vendorId: string,
  pickerId: string
): Promise<PickerVendorRequest> {
  const { data, error } = await supabase
    .from("picker_vendor_requests")
    .insert({ vendor_id: vendorId, picker_id: pickerId, status: "pending" })
    .select("id,picker_id,vendor_id,status,requested_at,responded_at")
    .single();
  if (error) throw error;
  return data as PickerVendorRequest;
}
