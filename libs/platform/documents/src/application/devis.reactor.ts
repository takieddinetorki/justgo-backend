import { Inject, Injectable, Logger, Optional, type OnApplicationBootstrap } from '@nestjs/common';
import { EVENT_BUS, type DomainEvent, type EventBus } from '@justgo/events';
import {
  PARTY_DIRECTORY_PORT,
  SELLER_IDENTITY_PORT,
  SERVICE_CATALOG_PORT,
  type PartyDirectoryPort,
  type SellerIdentityPort,
  type ServiceCatalogPort,
} from '@justgo/contracts';
import { DOCUMENTS_PORT, type DocumentsPort } from '../contract/documents.port';
import { breakdownFromTtc } from './tax';

/** reservations.* — consumed by name, not by importing reservations. */
const RESERVATION_QUOTED = 'reservations.ReservationQuoted';

interface QuotedPayload {
  reservationId: string;
  clientAccountId: string;
  supplierId: string;
  amountMinor: number;
  currency: string;
  note: string | null;
  expiresAt: string | null;
  rushSurchargeMinor: number | null;
  serviceTypeKey: string;
  slotStart: string;
  slotEnd: string;
  isRush: boolean;
}

/**
 * Issues the DEVIS when a workshop answers a booking with a price.
 *
 * A devis is a document, not a number in a column. The customer is being
 * asked to agree to a figure before anybody touches their car, and what
 * they agree to has to be something they can keep, print, show to
 * somebody else and check later — which is exactly what this module
 * already does for factures and confirmations.
 *
 * It uses the `quotation` type (DEV- series), the same one a parts quote
 * produces, so the product has ONE kind of devis rather than two things
 * both called that.
 *
 * IDEMPOTENT by `issueOnce`, which leans on the unique index over
 * (type, subject_type, subject_id). A booking is quoted at most once —
 * `rescheduled → quoted` is deliberately not a transition — so a
 * redelivered event hands back the devis that already exists instead of
 * burning a second number out of a gapless series.
 *
 * DEGRADES to the ids rather than failing to issue, like the
 * confirmation reactor: a devis naming the customer by id is a poor
 * document, but no devis at all means the customer cannot answer and the
 * booking expires.
 */
@Injectable()
export class DevisReactor implements OnApplicationBootstrap {
  private readonly logger = new Logger(DevisReactor.name);

  constructor(
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(DOCUMENTS_PORT) private readonly documents: DocumentsPort,
    @Optional() @Inject(PARTY_DIRECTORY_PORT) private readonly parties: PartyDirectoryPort | null,
    @Optional() @Inject(SELLER_IDENTITY_PORT) private readonly sellers: SellerIdentityPort | null,
    @Optional() @Inject(SERVICE_CATALOG_PORT) private readonly services: ServiceCatalogPort | null,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.bus.subscribe(RESERVATION_QUOTED, (e) => this.handle(e));
  }

  private async safely<T>(what: () => Promise<T | null>): Promise<T | null> {
    try {
      return await what();
    } catch (error) {
      this.logger.warn(`devis detail unavailable: ${(error as Error).message}`);
      return null;
    }
  }

  async handle(event: DomainEvent): Promise<void> {
    if (event.type !== RESERVATION_QUOTED) return;
    const p = event.payload as unknown as QuotedPayload;
    if (typeof p.amountMinor !== 'number' || p.amountMinor <= 0) return;

    const [customer, seller, service] = await Promise.all([
      this.safely(() => (this.parties ? this.parties.partyFor(p.clientAccountId) : Promise.resolve(null))),
      this.safely(() => (this.sellers ? this.sellers.sellerFor(p.supplierId) : Promise.resolve(null))),
      this.safely(() =>
        this.services ? this.services.getServiceType(p.serviceTypeKey) : Promise.resolve(null),
      ),
    ]);

    const label =
      (service?.labelI18n as Record<string, string> | undefined)?.['fr'] ??
      (service?.labelI18n as Record<string, string> | undefined)?.['en'] ??
      p.serviceTypeKey;

    /*
      The tax breakdown is shown because a devis is what somebody takes
      to decide, and in Algeria they decide on the TTC. Derived the same
      way the facture derives it — backwards out of the agreed figure —
      so the devis and the facture that follows it cannot disagree.
    */
    const tax = breakdownFromTtc(p.amountMinor);

    const payload: Record<string, unknown> = {
      Statut: 'Devis',
      Prestataire: seller?.legalName ?? p.supplierId,
      Client: customer?.name ?? p.clientAccountId,
      Prestation: label,
      'Rendez-vous': formatSlot(p.slotStart, p.slotEnd),
      Montant: money(p.amountMinor, p.currency),
      'Dont TVA': money(tax.tvaMinor, p.currency),
      Réservation: p.reservationId,
    };
    if (p.note) payload['Détail'] = p.note;
    if (p.isRush) payload['Urgence'] = 'Demandée par le client';
    if (p.rushSurchargeMinor !== null && p.rushSurchargeMinor > 0) {
      payload['Supplément urgence'] = money(p.rushSurchargeMinor, p.currency);
    }
    if (p.expiresAt) payload['Valable jusqu’au'] = formatSlot(p.expiresAt, null);

    try {
      const doc = await this.documents.issueOnce({
        type: 'quotation',
        subjectType: 'reservation',
        subjectId: p.reservationId,
        issuedToAccountId: p.clientAccountId,
        supplierId: p.supplierId,
        payload,
      });
      this.logger.log(`issued devis ${doc.number} for reservation ${p.reservationId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('documents_one_per_subject')) {
        this.logger.log(`reservation ${p.reservationId}: devis already issued, ignoring redelivery`);
        return;
      }
      throw error;
    }
  }
}

/**
 * `4 500,00 DZD` — the way an Algerian document writes it.
 *
 * Grouped by hand rather than with `toLocaleString('fr-FR')`, which
 * inserts a NARROW NO-BREAK SPACE (U+202F) on some Node builds and a
 * plain no-break space on others. Those bytes end up inside a sealed
 * PDF and inside the content hash, so the same devis would render
 * differently depending on which container issued it.
 */
function money(minor: number, currency: string): string {
  const major = String(Math.floor(minor / 100));
  const cents = String(minor % 100).padStart(2, '0');
  const grouped = major.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${grouped},${cents} ${currency}`;
}

/** `10/11/2026 08:00 - 12:00`, in UTC — the clock the slot was stored on. */
function formatSlot(startIso: string, endIso: string | null): string {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return startIso;
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${pad(start.getUTCDate())}/${pad(start.getUTCMonth() + 1)}/${start.getUTCFullYear()}`;
  const from = `${pad(start.getUTCHours())}:${pad(start.getUTCMinutes())}`;
  if (!endIso) return `${day} ${from}`;
  const end = new Date(endIso);
  if (Number.isNaN(end.getTime())) return `${day} ${from}`;
  return `${day} ${from} - ${pad(end.getUTCHours())}:${pad(end.getUTCMinutes())}`;
}
