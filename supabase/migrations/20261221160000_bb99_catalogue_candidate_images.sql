create or replace function private.capture_bb99_candidate_image()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_candidate_url text;
begin
  if new.universal_product_id is not null
     and new.invoice_raw->>'sourceSystem' = 'bb99' then
    v_candidate_url := nullif(trim(new.invoice_raw->>'sourceImageUrl'), '');
    if v_candidate_url ~* '^https?://' then
      update public.universal_products
      set candidate_image_url = coalesce(nullif(trim(candidate_image_url), ''), v_candidate_url),
          updated_at = now()
      where id = new.universal_product_id
        and nullif(trim(candidate_image_url), '') is null;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.capture_bb99_candidate_image() from public, anon, authenticated;

drop trigger if exists products_capture_bb99_candidate_image on public.products;
create trigger products_capture_bb99_candidate_image
after insert or update of universal_product_id, invoice_raw
on public.products
for each row
execute function private.capture_bb99_candidate_image();
