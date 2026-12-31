import { supabase } from "../lib/supabase";

export interface LaneWorker { id:string; worker_name:string; status:string; auth_user_id:string; is_owner?:boolean; link_pending?:boolean; }
export interface LanePickingTask { id:string; order_item_id:string; vendor_id:string; worker_id:string|null; quantity:number; status:string; assigned_at:string; picked_at:string|null; }
export interface PickerCandidate { id:string; full_name:string; city:string; locality:string|null; latitude:number|null; longitude:number|null; availability_status:string; application_status:string; distanceKm:number|null; }
export interface PickerVendorRequest { id:string; picker_id:string; vendor_id:string; status:string; requested_at:string; responded_at:string|null; }

export async function getCurrentVendorId():Promise<string|null>{
 const{data:authData,error:authError}=await supabase.auth.getUser();if(authError||!authData.user)return null;
 const{data,error}=await supabase.from("vendors").select("id").eq("auth_user_id",authData.user.id).maybeSingle();if(error)throw error;return data?.id??null;
}
export async function getLaneWorkers(vendorId:string):Promise<LaneWorker[]>{
 const{data:vendor,error:vendorError}=await supabase.from("vendors").select("auth_user_id").eq("id",vendorId).maybeSingle();
 if(vendorError)throw vendorError;
 const ownerAuthUserId=vendor?.auth_user_id||null;

 // Vendor-created approved Picker profiles are the authoritative roster.
 // Keep them visible even if their vendor_workers link is temporarily absent.
 const{data:profiles,error:profileError}=await supabase
  .from("picker_profiles")
  .select("auth_user_id,full_name,application_status,registration_source,created_by_vendor_id")
  .eq("created_by_vendor_id",vendorId)
  .eq("registration_source","vendor")
  .eq("application_status","approved");
 if(profileError)throw profileError;

 let query=supabase.from("vendor_workers")
  .select("id,worker_name,status,auth_user_id")
  .eq("vendor_id",vendorId)
  .eq("status","active")
  .order("worker_name");
 if(ownerAuthUserId)query=query.neq("auth_user_id",ownerAuthUserId);
 const{data:workerRows,error}=await query;
 if(error)throw error;

 const profileByAuthId=new Map((profiles||[]).filter((p:any)=>p.auth_user_id).map((p:any)=>[p.auth_user_id,p]));
 const workersByAuthId=new Map((workerRows||[]).filter((w:any)=>w.auth_user_id).map((w:any)=>[w.auth_user_id,w]));
 const result:LaneWorker[]=[];
 const included=new Set<string>();

 for(const profile of profileByAuthId.values() as any){
  if(!profile.auth_user_id||profile.auth_user_id===ownerAuthUserId)continue;
  const worker=workersByAuthId.get(profile.auth_user_id) as any;
  if(worker){
   result.push({...worker,worker_name:worker.worker_name||profile.full_name});
   included.add(worker.id);
  }else{
   // Informational fallback; not eligible for assignment/removal until linked.
   result.push({id:profile.auth_user_id,auth_user_id:profile.auth_user_id,worker_name:profile.full_name||"Picker",status:"link_pending",link_pending:true} as LaneWorker);
  }
 }

 for(const worker of workerRows||[]){
  if(worker.auth_user_id===ownerAuthUserId||included.has(worker.id))continue;
  if(worker.auth_user_id&&profileByAuthId.has(worker.auth_user_id))continue;
  result.push(worker as LaneWorker);
 }
 return result.sort((a,b)=>a.worker_name.localeCompare(b.worker_name));
}
export async function removeLaneWorker(workerId:string,vendorId:string){
 const{data:worker,error:we}=await supabase.from("vendor_workers").select("auth_user_id").eq("id",workerId).eq("vendor_id",vendorId).maybeSingle();
 if(we)throw we;
 const{error}=await supabase.from("vendor_workers").update({status:"inactive",updated_at:new Date().toISOString()}).eq("id",workerId).eq("vendor_id",vendorId);
 if(error)throw error;
}
export async function getLanePickingTasks(vendorId:string,orderItemIds:string[]):Promise<LanePickingTask[]>{
 if(!orderItemIds.length)return[];
 const{data,error}=await supabase.from("order_item_picking_tasks").select("id,order_item_id,vendor_id,worker_id,quantity,status,assigned_at,picked_at").eq("vendor_id",vendorId).in("order_item_id",orderItemIds);
 if(error)throw error;
 return(data||[]) as LanePickingTask[];
}

function distanceKm(aLat:number,aLng:number,bLat:number,bLng:number){const r=6371;const dLat=(bLat-aLat)*Math.PI/180;const dLng=(bLng-aLng)*Math.PI/180;const x=Math.sin(dLat/2)**2+Math.cos(aLat*Math.PI/180)*Math.cos(bLat*Math.PI/180)*Math.sin(dLng/2)**2;return r*2*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));}
export async function getPickerCandidates(vendorId:string):Promise<PickerCandidate[]>{
 const{data:vendor,error:ve}=await supabase.from("vendor_profiles").select("latitude,longitude").eq("vendor_id",vendorId).maybeSingle();if(ve)throw ve;
 const{data,error}=await supabase.from("picker_profiles").select("id,full_name,city,locality,latitude,longitude,availability_status,application_status").eq("application_status","approved").eq("availability_status","available").is("created_by_vendor_id",null).order("full_name");if(error)throw error;
 const lat=vendor?.latitude??null,lng=vendor?.longitude??null;
 return(data||[]).map((p:any)=>({...p,distanceKm:lat!==null&&lng!==null&&p.latitude!==null&&p.longitude!==null?distanceKm(lat,lng,p.latitude,p.longitude):null})).sort((a:any,b:any)=>(a.distanceKm??999999)-(b.distanceKm??999999)) as PickerCandidate[];
}
export async function getPickerRequests(vendorId:string):Promise<PickerVendorRequest[]>{const{data,error}=await supabase.from("picker_vendor_requests").select("id,picker_id,vendor_id,status,requested_at,responded_at").eq("vendor_id",vendorId).order("requested_at",{ascending:false});if(error)throw error;return(data||[]) as PickerVendorRequest[];}
export async function requestPicker(vendorId:string,pickerId:string):Promise<PickerVendorRequest>{const{data,error}=await supabase.from("picker_vendor_requests").insert({vendor_id:vendorId,picker_id:pickerId,status:"pending"}).select("id,picker_id,vendor_id,status,requested_at,responded_at").single();if(error)throw error;return data as PickerVendorRequest;}
