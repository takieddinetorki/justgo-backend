import { Pool } from 'pg';

/** A country a form may offer, with the code its phone field needs. */
export interface CountryDTO {
  /** ISO 3166-1 alpha-2, the same two letters stored on every address. */
  code: string;
  /** E.164 calling code without the plus: `213`. */
  dialCode: string;
  labelI18n: Record<string, string>;
  /** Where a number with no country is assumed to belong. Exactly one. */
  isDefault: boolean;
}

/** An administrative division. Algeria's wilayas, today. */
export interface WilayaDTO {
  /** `01`..`69`, as printed on every official document and plate. */
  code: string;
  countryCode: string;
  name: string;
}

interface CountryRow {
  code: string;
  dial_code: string;
  label_i18n: Record<string, string>;
  is_default: boolean;
}

interface WilayaRow {
  code: string;
  country_code: string;
  name: string;
}

/**
 * Reads `catalogue.countries` and `catalogue.wilayas` — reference data the
 * apps used to carry as hardcoded dropdowns.
 *
 * Both lists are ordered by the database, not by the client: a country
 * list sorted in JS sorts by the raw string and puts "Algerie" after
 * "Algeria" depending on which label the app happens to hold.
 */
export class PgPlacesRepository {
  constructor(private readonly pool: Pool) {}

  async listCountries(): Promise<CountryDTO[]> {
    const res = await this.pool.query<CountryRow>(
      `select code, dial_code, label_i18n, is_default
         from catalogue.countries
        where active
        order by is_default desc, code`,
    );
    return res.rows.map((r) => ({
      code: r.code,
      dialCode: r.dial_code,
      labelI18n: r.label_i18n,
      isDefault: r.is_default,
    }));
  }

  /**
   * Wilayas, ordered by their LEGAL NUMBER rather than by name.
   *
   * That is the order they appear in on paperwork and the order people
   * recite them in; an alphabetical list makes somebody hunt for 16.
   * `code` is text so `order by code` is already numeric here — the
   * values are zero-padded to two digits.
   */
  async listWilayas(countryCode = 'DZ'): Promise<WilayaDTO[]> {
    const res = await this.pool.query<WilayaRow>(
      `select code, country_code, name
         from catalogue.wilayas
        where active and country_code = $1
        order by code`,
      [countryCode],
    );
    return res.rows.map((r) => ({
      code: r.code,
      countryCode: r.country_code,
      name: r.name,
    }));
  }
}
