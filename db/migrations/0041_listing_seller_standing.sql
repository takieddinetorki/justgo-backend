-- Filter cars by the seller's rating, and show the verified badge on a
-- listing — without marketplace reading the suppliers schema (§17.4).
--
-- A showroom's standing lives on `suppliers.suppliers` (verified_at,
-- rating, rating_count). Marketplace may not read it, and a browse that
-- asked a port per row would be an N+1 on the busiest public endpoint in
-- the product.
--
-- So: a projection, kept current by a reactor on `suppliers.SupplierUpdated`
-- — the event that already carries `isVerified`, `rating` and `ratingCount`,
-- and is already emitted by the profile edit, the verification decision and
-- the rating recomputation alike. Exactly the pattern discovery uses for its
-- directory; a read model is a query, not a bounded context.
--
-- WHY A TABLE PER SUPPLIER rather than columns on each listing: a rating
-- changes on every review, and a showroom with 80 cars would mean 80 row
-- updates for one star. One row, joined at read time, and a new listing
-- picks up the current standing with no backfill.

create table marketplace.supplier_standing (
  supplier_id uuid primary key,
  is_verified boolean not null default false,
  -- Same precision as the suppliers table and the discovery directory:
  -- one decimal, because that is what a star row can show.
  rating numeric(2,1),
  rating_count int not null default 0,
  updated_at timestamptz not null default now()
);

-- The browse filters on these two together, and reads nothing else.
create index supplier_standing_filter_idx
  on marketplace.supplier_standing (is_verified, rating desc nulls last);

alter table marketplace.supplier_standing enable row level security;
-- A seller's public standing is already shown on their listings and in the
-- directory; there is nothing here a browser cannot already see.
create policy supplier_standing_public_read on marketplace.supplier_standing
  for select to anon, authenticated using (true);
