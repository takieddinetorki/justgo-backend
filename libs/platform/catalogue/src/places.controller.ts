import { Controller, Get, Inject, Query } from '@nestjs/common';
import { Public } from '@justgo/auth';
import {
  PLACES_REPOSITORY,
  type PgPlacesRepository,
  type CountryDTO,
  type WilayaDTO,
} from './infra/places.tokens';

/**
 * Countries and wilayas, so no form ships its own copy.
 *
 * PUBLIC, and it has to be: a sign-up form draws its country list and its
 * dial code before anybody has an account, so an authenticated endpoint
 * would leave the app with a hardcoded list for exactly the screen that
 * matters most. There is nothing here that is not already printed on
 * every official document in the country.
 */
@Controller('catalogue')
export class PlacesController {
  constructor(@Inject(PLACES_REPOSITORY) private readonly places: PgPlacesRepository) {}

  @Public()
  @Get('countries')
  async countries(): Promise<{ items: CountryDTO[] }> {
    return { items: await this.places.listCountries() };
  }

  /**
   * `?country=` defaults to DZ, which is the only one with divisions
   * seeded. A country with none answers an empty list rather than an
   * error — "this country has no wilayas" is a fact, not a failure.
   */
  @Public()
  @Get('wilayas')
  async wilayas(@Query('country') country?: string): Promise<{ items: WilayaDTO[] }> {
    const code = (country ?? 'DZ').toUpperCase();
    return { items: await this.places.listWilayas(code) };
  }
}
