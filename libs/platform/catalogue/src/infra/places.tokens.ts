export { PgPlacesRepository } from './pg-places.repository';
export type { CountryDTO, WilayaDTO } from './pg-places.repository';

/** Injection token for the reference-data reader. */
export const PLACES_REPOSITORY = Symbol('PLACES_REPOSITORY');
