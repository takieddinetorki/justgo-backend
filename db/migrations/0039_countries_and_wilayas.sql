-- Countries and wilayas as DATA, so a form never ships a hardcoded list.
--
-- Both were already being collected and neither existed: `country char(2)`
-- sits on suppliers, accounts, branches and listings with nothing behind it,
-- and the apps carried their own dropdowns. A list in an app is a list that
-- goes stale in an app, one build at a time, and the wilayas are the proof:
-- the Orea product shipped a 58-entry list with an invented commune in place
-- of Ouled Djellal and seven wrong numbers before it was corrected.
--
-- They live in `catalogue` because that is where reference data already is
-- (assembly_groups, service_types) and because it is the one schema every
-- vertical may read from.

create table catalogue.countries (
  -- ISO 3166-1 alpha-2, the same two letters already stored everywhere else.
  code char(2) primary key,
  -- E.164 calling code WITHOUT the plus, as text: '213', not 213. Leading
  -- zeros exist in this space and an integer would eat them.
  dial_code text not null,
  label_i18n jsonb not null,
  -- Where a phone number with no country is assumed to belong.
  is_default boolean not null default false,
  active boolean not null default true
);

-- Exactly one default, enforced rather than trusted.
create unique index countries_one_default on catalogue.countries (is_default)
  where is_default;

create index countries_active_idx on catalogue.countries (code) where active;

/*
  The 69 Algerian wilayas, with the numbers the law gives them: decret
  n 84-79 du 3 avril 1984 as completed, the last eleven (59 to 69) by decret
  presidentiel n 26-206 du 25 mai 2026 (Journal officiel n 40, 3 juin 2026).

  `code` is text, not an integer: these are '01'..'69' on every official
  document and on every plate, and dropping the leading zero is how a
  wilaya stops matching what a user reads off their carte grise.
*/
create table catalogue.wilayas (
  code text primary key,
  country_code char(2) not null references catalogue.countries(code),
  name text not null,
  active boolean not null default true
);

create index wilayas_country_idx on catalogue.wilayas (country_code, code) where active;

-- Readable by anyone, including a signed-out app drawing its sign-up form.
alter table catalogue.countries enable row level security;
create policy countries_public_read on catalogue.countries
  for select to anon, authenticated using (active);

alter table catalogue.wilayas enable row level security;
create policy wilayas_public_read on catalogue.wilayas
  for select to anon, authenticated using (active);

/*
  The countries the product actually serves today. Deliberately short: a
  dropdown of 195 countries on an Algerian app is a worse form, and adding
  one later is an INSERT, not a release.
*/
insert into catalogue.countries (code, dial_code, label_i18n, is_default) values
  ('DZ', '213', '{"en":"Algeria","fr":"Algerie","ar":"الجزائر"}', true),
  ('TN', '216', '{"en":"Tunisia","fr":"Tunisie","ar":"تونس"}', false),
  ('MA', '212', '{"en":"Morocco","fr":"Maroc","ar":"المغرب"}', false),
  ('FR', '33',  '{"en":"France","fr":"France","ar":"فرنسا"}', false)
on conflict (code) do update set
  dial_code = excluded.dial_code,
  label_i18n = excluded.label_i18n;

insert into catalogue.wilayas (code, country_code, name) values
  ('01','DZ','Adrar'),
  ('02','DZ','Chlef'),
  ('03','DZ','Laghouat'),
  ('04','DZ','Oum El Bouaghi'),
  ('05','DZ','Batna'),
  ('06','DZ','Béjaïa'),
  ('07','DZ','Biskra'),
  ('08','DZ','Béchar'),
  ('09','DZ','Blida'),
  ('10','DZ','Bouira'),
  ('11','DZ','Tamanrasset'),
  ('12','DZ','Tébessa'),
  ('13','DZ','Tlemcen'),
  ('14','DZ','Tiaret'),
  ('15','DZ','Tizi Ouzou'),
  ('16','DZ','Alger'),
  ('17','DZ','Djelfa'),
  ('18','DZ','Jijel'),
  ('19','DZ','Sétif'),
  ('20','DZ','Saïda'),
  ('21','DZ','Skikda'),
  ('22','DZ','Sidi Bel Abbès'),
  ('23','DZ','Annaba'),
  ('24','DZ','Guelma'),
  ('25','DZ','Constantine'),
  ('26','DZ','Médéa'),
  ('27','DZ','Mostaganem'),
  ('28','DZ','M’Sila'),
  ('29','DZ','Mascara'),
  ('30','DZ','Ouargla'),
  ('31','DZ','Oran'),
  ('32','DZ','El Bayadh'),
  ('33','DZ','Illizi'),
  ('34','DZ','Bordj Bou Arréridj'),
  ('35','DZ','Boumerdès'),
  ('36','DZ','El Tarf'),
  ('37','DZ','Tindouf'),
  ('38','DZ','Tissemsilt'),
  ('39','DZ','El Oued'),
  ('40','DZ','Khenchela'),
  ('41','DZ','Souk Ahras'),
  ('42','DZ','Tipaza'),
  ('43','DZ','Mila'),
  ('44','DZ','Aïn Defla'),
  ('45','DZ','Naâma'),
  ('46','DZ','Aïn Témouchent'),
  ('47','DZ','Ghardaïa'),
  ('48','DZ','Relizane'),
  ('49','DZ','Timimoun'),
  ('50','DZ','Bordj Badji Mokhtar'),
  ('51','DZ','Ouled Djellal'),
  ('52','DZ','Béni Abbès'),
  ('53','DZ','In Salah'),
  ('54','DZ','In Guezzam'),
  ('55','DZ','Touggourt'),
  ('56','DZ','Djanet'),
  ('57','DZ','El M’Ghair'),
  ('58','DZ','El Meniaa'),
  ('59','DZ','Aflou'),
  ('60','DZ','Barika'),
  ('61','DZ','El Kantara'),
  ('62','DZ','Bir El Ater'),
  ('63','DZ','El Aricha'),
  ('64','DZ','Ksar Chellala'),
  ('65','DZ','Aïn Ouessara'),
  ('66','DZ','Messaad'),
  ('67','DZ','Ksar El Boukhari'),
  ('68','DZ','Bou Saâda'),
  ('69','DZ','El Abiodh Sidi Cheikh')
on conflict (code) do update set name = excluded.name;
