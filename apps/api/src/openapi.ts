import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';

/**
 * OpenAPI 3 spec — the contract of record (§15). Because request/response
 * bodies are validated with zod (not class DTOs), schemas and examples are
 * attached here explicitly rather than reflected. Served at /v1/docs (UI) and
 * /v1/docs-json (raw). INTEGRATION_GUIDE.md is the exhaustive companion.
 */

const DESCRIPTION = [
  'Backend for the JustGo automotive marketplace — one API for the Client',
  '("Orange") and Supplier ("Green") apps.',
  '',
  '## Auth — two steps, not one',
  '1. **Sign in with the self-hosted Supabase GoTrue** (email or phone). It',
  '   returns an access token that proves WHO the user is.',
  '2. **Exchange it at `POST /v1/auth/session`** for a JustGo session token',
  '   that also says what they may DO. Send that one as',
  '   `Authorization: Bearer <token>` on every other call.',
  '',
  'Step 2 is not optional. Roles and permissions are rows in the identity',
  'schema, so a raw GoTrue token arrives with none — and every endpoint',
  'behind a permission returns **403**. The exchange also carries the',
  '`supplier_id` claim that puts an endpoint into supplier mode.',
  '',
  'The session token keeps GoTrue’s `sub`, `role` and `aud`, so it still works',
  'against Supabase Realtime and PostgREST. It never outlives the GoTrue token',
  'it came from — re-exchange after every refresh.',
  '',
  '## Conventions',
  '- **Money** is always `{ amountMinor, currency }` — integer minor units + ISO-4217.',
  '- **Timestamps** are UTC ISO-8601.',
  '- **Idempotency**: creating POSTs accept an `Idempotency-Key` header.',
  '- **Errors** use a stable envelope: `{ error: { code, message, details }, traceId }`.',
  '- **Lists** return `{ items: [...] }` (cursor pagination lands with volume).',
  '',
  '## Realtime',
  'Live updates broadcast over the self-hosted **Supabase Realtime** on channels',
  '`supplier:{supplierId}`, `request:{requestId}`, and `account:{accountId}`.',
  'See INTEGRATION_GUIDE.md.',
].join('\n');

function schemas(): Record<string, unknown> {
  const money = {
    type: 'object',
    required: ['amountMinor', 'currency'],
    properties: {
      amountMinor: { type: 'integer', example: 9500, description: 'Integer minor units (e.g. cents).' },
      currency: { type: 'string', example: 'EUR', description: 'ISO-4217 alpha-3.' },
    },
  };
  return {
    Money: money,
    ErrorEnvelope: {
      type: 'object',
      properties: {
        error: {
          type: 'object',
          properties: {
            code: { type: 'string', example: 'VALIDATION_FAILED' },
            message: { type: 'string' },
            details: { type: 'object', additionalProperties: true },
          },
        },
        traceId: { type: 'string', nullable: true },
      },
    },
    Account: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        authUserId: { type: 'string', format: 'uuid' },
        firstName: { type: 'string', nullable: true },
        familyName: { type: 'string', nullable: true },
        email: {
          type: 'string',
          nullable: true,
          description:
            'CONTACT email, not the sign-in identity. GoTrue owns the credential; changing this does not change what you log in with.',
        },
        phone: { type: 'string', nullable: true },
        dob: { type: 'string', format: 'date', nullable: true },
        city: { type: 'string', nullable: true },
        country: { type: 'string', nullable: true },
        avatar: { ...ref('MediaRef'), nullable: true },
        locale: { type: 'string', enum: ['en', 'es', 'fr'] },
        roles: { type: 'array', items: { type: 'string' } },
        deletedAt: {
          type: 'string',
          format: 'date-time',
          nullable: true,
          description:
            'Set once the account has been closed. The row survives because other people records reference it, but the person is anonymised and holds no role.',
        },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    Session: {
      type: 'object',
      properties: {
        accessToken: { type: 'string', description: 'Send as `Authorization: Bearer …`.' },
        tokenType: { type: 'string', enum: ['Bearer'] },
        expiresIn: {
          type: 'integer',
          example: 3600,
          description: 'Seconds. Capped by the GoTrue token this was exchanged from.',
        },
        account: { $ref: '#/components/schemas/Account' },
        roles: { type: 'array', items: { type: 'string' }, example: ['supplier_owner'] },
        permissions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Resolved for the requested scope, not the union of every role.',
          example: ['quote.submit', 'supplier.requests.read'],
        },
        supplier: {
          type: 'object',
          nullable: true,
          description: 'Null for a client session.',
          properties: {
            supplierId: { type: 'string', format: 'uuid' },
            branchId: { type: 'string', format: 'uuid', nullable: true },
          },
        },
        supplierScopes: {
          type: 'array',
          description: 'Every supplier this account could scope to — offer a choice when >1.',
          items: {
            type: 'object',
            properties: {
              supplierId: { type: 'string', format: 'uuid' },
              branchId: { type: 'string', format: 'uuid', nullable: true },
              roleKey: { type: 'string', example: 'supplier_owner' },
            },
          },
        },
      },
    },
    Quote: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        requestId: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid' },
        kind: { type: 'string', enum: ['price', 'alternative'], nullable: true },
        amount: { allOf: [{ $ref: '#/components/schemas/Money' }], nullable: true },
        altName: { type: 'string', nullable: true },
        altReference: { type: 'string', nullable: true },
        altTecdocArticleId: { type: 'integer', nullable: true },
        status: {
          type: 'string',
          enum: ['pending', 'quoted', 'rejected', 'accepted', 'refused', 'closed'],
        },
        reason: { type: 'string', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
        isBest: { type: 'boolean', description: 'True for the current lowest priced quote.' },
      },
    },
    PartRequest: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        clientAccountId: { type: 'string', format: 'uuid' },
        vehicleId: { type: 'string', format: 'uuid', nullable: true },
        tecdocArticleId: { type: 'integer', nullable: true },
        categoryKey: { type: 'string', nullable: true },
        freeText: { type: 'string', nullable: true },
        photoUrl: { type: 'string', nullable: true },
        quantity: { type: 'integer' },
        strategy: { type: 'string', enum: ['all', 'single'] },
        status: {
          type: 'string',
          enum: ['pending', 'awaiting_client', 'accepted', 'refused', 'expired', 'cancelled'],
        },
        createdAt: { type: 'string', format: 'date-time' },
        expiresAt: { type: 'string', format: 'date-time', nullable: true },
        quotes: { type: 'array', items: { $ref: '#/components/schemas/Quote' } },
        bestQuoteId: { type: 'string', format: 'uuid', nullable: true },
      },
    },
    Order: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        requestId: { type: 'string', format: 'uuid', nullable: true },
        quoteId: { type: 'string', format: 'uuid', nullable: true },
        clientAccountId: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid' },
        fulfilment: { type: 'string', enum: ['home', 'pickup', 'carrier', 'install'] },
        workshopSupplierId: { type: 'string', format: 'uuid', nullable: true },
        appointmentAt: { type: 'string', format: 'date-time', nullable: true },
        amount: { allOf: [{ $ref: '#/components/schemas/Money' }], nullable: true },
        status: {
          type: 'string',
          enum: ['created', 'confirmed', 'in_progress', 'completed', 'cancelled'],
        },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    Supplier: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        ownerAccountId: { type: 'string', format: 'uuid' },
        verticalKey: { type: 'string', example: 'part_store' },
        name: { type: 'string' },
        isOpen: { type: 'boolean' },
        isMultiBranch: { type: 'boolean' },
        city: { type: 'string', nullable: true },
        country: { type: 'string', nullable: true },
        address: { type: 'string', nullable: true },
        legalName: {
          type: 'string',
          nullable: true,
          description: 'Registered name, as it must appear on a facture.',
        },
        nif: { type: 'string', nullable: true, description: 'Numero d identification fiscale.' },
        nis: { type: 'string', nullable: true, description: 'Numero d identification statistique.' },
        rc: { type: 'string', nullable: true, description: 'Registre de commerce.' },
        taxArticle: { type: 'string', nullable: true, description: 'Article d imposition.' },
        description: { type: 'string', nullable: true },
        phone: { type: 'string', nullable: true },
        email: { type: 'string', nullable: true },
        logo: { ...ref('MediaRef'), nullable: true },
        cover: { ...ref('MediaRef'), nullable: true },
        hours: { ...ref('OpeningHours'), nullable: true },
        rating: {
          type: 'number',
          nullable: true,
          example: 4.6,
          description: 'Average of published reviews, one decimal. Null until the first one.',
        },
        ratingCount: {
          type: 'integer',
          example: 42,
          description:
            'How many reviews that average is over. Show it: 5.0 from one person is not 5.0 from four hundred.',
        },
        isVerified: {
          type: 'boolean',
          description:
            'The badge. Awarded by JustGo through PATCH /v1/supplier/{id}/verification and by nothing else - a business cannot set it on itself.',
        },
        verifiedAt: { type: 'string', format: 'date-time', nullable: true },
        verificationNote: {
          type: 'string',
          nullable: true,
          description: 'Ops only. Returned on the verification decision, never on any other read.',
        },
        closedAt: {
          type: 'string',
          format: 'date-time',
          nullable: true,
          description:
            'Set once the business has closed for good. Distinct from isOpen, which only means "open right now".',
        },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
      },
    },
    MediaRef: {
      type: 'object',
      description:
        'An object in a private bucket. Upload through POST /v1/media/uploads, send the returned path back, and read it later as a short-lived signed URL. Never a URL on its own.',
      properties: {
        bucket: { type: 'string', example: 'supplier-media' },
        path: { type: 'string', example: '8f1c.../1730300000_logo.png' },
      },
    },
    OpeningHours: {
      type: 'object',
      description:
        'Per weekday, zero or more intervals, in the business own local time. A missing day is closed. Two intervals is a shop that shuts for lunch - which is why this is not seven pairs of fields.',
      additionalProperties: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            from: { type: 'string', example: '09:00' },
            to: { type: 'string', example: '12:30' },
          },
        },
      },
      example: {
        mon: [
          { from: '09:00', to: '12:30' },
          { from: '14:00', to: '18:00' },
        ],
        fri: [],
      },
    },
    Branch: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid' },
        name: { type: 'string', example: 'Succursale Bab Ezzouar' },
        address: { type: 'string', nullable: true },
        city: { type: 'string', nullable: true },
        country: { type: 'string', nullable: true },
        phone: { type: 'string', nullable: true },
        isOpen: { type: 'boolean' },
        hours: { ...ref('OpeningHours'), nullable: true },
        lat: { type: 'number', nullable: true },
        lng: { type: 'number', nullable: true },
        closedAt: { type: 'string', format: 'date-time', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    Review: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid' },
        authorAccountId: { type: 'string', format: 'uuid' },
        rating: { type: 'integer', minimum: 1, maximum: 5, example: 5 },
        body: { type: 'string', nullable: true },
        status: { type: 'string', enum: ['published', 'removed'] },
        source: {
          type: 'string',
          enum: ['order', 'reservation'],
          description:
            'Which completed dealing earned the right to write this. Every review on the platform has one, so it is safe to render as a verified-purchase mark.',
        },
        reply: {
          type: 'object',
          nullable: true,
          description: 'The business single answer, if it has given one.',
          properties: {
            reviewId: { type: 'string', format: 'uuid' },
            supplierId: { type: 'string', format: 'uuid' },
            authorAccountId: { type: 'string', format: 'uuid' },
            body: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
      },
    },
    ReviewPage: {
      type: 'object',
      properties: {
        items: { type: 'array', items: ref('Review') },
        nextCursor: { type: 'string', nullable: true },
        summary: {
          type: 'object',
          description:
            'The whole business average, not this page - so one call renders the header.',
          properties: {
            rating: { type: 'number', nullable: true, example: 4.6 },
            ratingCount: { type: 'integer', example: 42 },
          },
        },
      },
    },
    Notification: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        type: { type: 'string', example: 'quote.received' },
        title: { type: 'string', nullable: true },
        body: { type: 'string', nullable: true },
        refId: { type: 'string', format: 'uuid', nullable: true },
        read: { type: 'boolean' },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    AssemblyGroup: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        key: { type: 'string', example: 'braking' },
        label: {
          type: 'object',
          properties: { en: { type: 'string' }, es: { type: 'string' }, fr: { type: 'string' } },
        },
        parentId: { type: 'integer', nullable: true },
      },
    },
    ArticleRef: {
      type: 'object',
      properties: {
        articleId: { type: 'integer' },
        name: { type: 'string' },
        brand: { type: 'string' },
        reference: { type: 'string' },
        assemblyGroupId: { type: 'integer', nullable: true },
      },
    },
    Vehicle: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        ownerAccountId: { type: 'string', format: 'uuid' },
        name: { type: 'string', nullable: true, example: 'Ma Clio' },
        brand: { type: 'string', nullable: true, example: 'Renault' },
        model: { type: 'string', nullable: true, example: 'Clio IV' },
        year: { type: 'integer', nullable: true, example: 2018 },
        vin: { type: 'string', nullable: true },
        plate: { type: 'string', nullable: true, example: '00123-116-16' },
        mileageKm: { type: 'integer', nullable: true, example: 84000 },
        mileageUpdatedAt: {
          type: 'string',
          format: 'date-time',
          description:
            'When the odometer was last STATED, by the server clock. Not `updatedAt`, which moves when the car is renamed or its health status changes.',
        },
        mileageUpdateRequired: {
          type: 'boolean',
          description:
            'True once the reading is 30 days old or more. Computed in SQL against the database clock, so every device agrees and it clears everywhere the instant a valid reading is saved.',
        },
        tecdocVehicleTypeId: { type: 'integer', nullable: true },
        tecdocManufacturerId: { type: 'integer', nullable: true },
        tecdocModelId: { type: 'integer', nullable: true },
        healthStatus: {
          type: 'string',
          enum: ['optimal', 'good', 'warning', 'critical', 'urgent'],
        },
        photoUrl: { type: 'string', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    Country: {
      type: 'object',
      description:
        'A country a form may offer, with the dial code its phone field needs. Exactly one row is `isDefault`.',
      properties: {
        code: { type: 'string', minLength: 2, maxLength: 2, example: 'DZ' },
        dialCode: {
          type: 'string',
          example: '213',
          description: 'E.164 calling code WITHOUT the plus. Text, not a number.',
        },
        labelI18n: { type: 'object', additionalProperties: { type: 'string' } },
        isDefault: { type: 'boolean' },
      },
    },
    Wilaya: {
      type: 'object',
      description:
        'An Algerian wilaya. `code` is text and zero-padded (`01`..`69`) because that is how it appears on every plate and document.',
      properties: {
        code: { type: 'string', example: '16' },
        countryCode: { type: 'string', example: 'DZ' },
        name: { type: 'string', example: 'Alger' },
      },
    },
    TermsAcceptance: {
      type: 'object',
      description: 'One recorded consent. Kept per version, never collapsed to a flag.',
      properties: {
        version: { type: 'string', example: '2026-12-01' },
        acceptedAt: { type: 'string', format: 'date-time' },
      },
    },
    MileageHistoryEntry: {
      type: 'object',
      description:
        'One recorded reading. `source` separates what the owner confirmed from what support typed in on their behalf — they are not the same evidence.',
      properties: {
        id: { type: 'string', format: 'uuid' },
        vehicleId: { type: 'string', format: 'uuid' },
        previousKm: { type: 'integer', nullable: true, example: 84000 },
        newKm: { type: 'integer', example: 86500 },
        source: { type: 'string', enum: ['client', 'support'] },
        actorAccountId: { type: 'string', format: 'uuid', nullable: true },
        recordedAt: { type: 'string', format: 'date-time' },
      },
    },
    NotificationAccess: {
      type: 'object',
      description:
        'Whether this account may be shown its notifications. Locked when ANY of its cars has a reading 30 days old or more; it names the one overdue longest so the app can open that car rather than a list. An account with no cars is never locked.',
      properties: {
        locked: { type: 'boolean' },
        reason: {
          type: 'string',
          enum: ['MILEAGE_UPDATE_REQUIRED'],
          nullable: true,
        },
        vehicleId: { type: 'string', format: 'uuid', nullable: true },
        lastUpdatedAt: { type: 'string', format: 'date-time', nullable: true },
        dueAt: { type: 'string', format: 'date-time', nullable: true },
      },
    },
    MaintenanceTask: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        vehicleId: { type: 'string', format: 'uuid' },
        title: { type: 'string', example: 'Vidange' },
        intervalKm: { type: 'integer', nullable: true, example: 10000 },
        intervalMonths: { type: 'integer', nullable: true, example: 12 },
        dueAtKm: { type: 'integer', nullable: true },
        dueDate: { type: 'string', format: 'date', nullable: true },
        status: { type: 'string', enum: ['pending', 'due', 'done', 'dismissed'] },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    HealthEntry: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        vehicleId: { type: 'string', format: 'uuid' },
        systemArea: { type: 'string', nullable: true, example: 'braking' },
        status: { type: 'string', nullable: true, example: 'warning' },
        note: { type: 'string', nullable: true },
        mileageKm: { type: 'integer', nullable: true },
        at: { type: 'string', format: 'date-time' },
      },
    },
    AssistanceRequest: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        clientAccountId: { type: 'string', format: 'uuid' },
        vehicleId: { type: 'string', format: 'uuid', nullable: true },
        serviceType: {
          type: 'string',
          enum: ['breakdown', 'tow', 'battery', 'tyre', 'fuel', 'lockout'],
        },
        description: { type: 'string', nullable: true },
        lat: { type: 'number', example: 36.7538 },
        lng: { type: 'number', example: 3.0588 },
        pickupAddress: { type: 'string', nullable: true },
        assignedSupplierId: { type: 'string', format: 'uuid', nullable: true },
        status: {
          type: 'string',
          enum: ['requested', 'dispatched', 'en_route', 'completed', 'cancelled'],
        },
        createdAt: { type: 'string', format: 'date-time' },
        amountMinor: {
          type: 'integer',
          nullable: true,
          example: 450000,
          description:
            'What the supplier charged, in integer MINOR units — 450000 is 4 500,00 DZD. Null until the job is priced, and it stays null for a completion that carried no charge, which is a real outcome and not missing data.',
        },
        currency: { type: 'string', minLength: 3, maxLength: 3, nullable: true, example: 'DZD' },
        chargedAt: {
          type: 'string',
          format: 'date-time',
          nullable: true,
          description: 'When the amount was stated, which can be after the completion.',
        },
      },
    },
    Reservation: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        clientAccountId: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid' },
        branchId: { type: 'string', format: 'uuid', nullable: true },
        serviceTypeKey: { type: 'string', example: 'oil_change' },
        vehicleId: { type: 'string', format: 'uuid', nullable: true },
        slotStart: { type: 'string', format: 'date-time' },
        slotEnd: { type: 'string', format: 'date-time' },
        status: {
          type: 'string',
          enum: [
            'pending',
            'quoted',
            'accepted',
            'rejected',
            'declined',
            'expired',
            'rescheduled',
            'completed',
            'cancelled',
          ],
          description:
            'FOUR ways a booking does not happen, kept apart on purpose: `rejected` the workshop said no, `declined` the customer refused the price, `expired` nobody answered the devis in time, `cancelled` the customer walked away before any price existed.',
        },
        quote: {
          allOf: [ref('Devis')],
          nullable: true,
          description: 'The devis, once the workshop has sent one. Null before that, and null for a fixed-price service that never needs one.',
        },
        isRush: {
          type: 'boolean',
          description:
            'The customer asked for it urgently. A REQUEST, not a price — the workshop decides what urgency is worth and puts it in the devis.',
        },
        halfDay: {
          type: 'string',
          enum: ['morning', 'afternoon'],
          nullable: true,
          description:
            'What was asked for, when the booking was made that way. `slotStart`/`slotEnd` remain the authority on when the appointment is; this is here so the app can show "Matin" without reverse-engineering it from 08:00.',
        },
        note: { type: 'string', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
        amountMinor: {
          type: 'integer',
          nullable: true,
          example: 450000,
          description:
            'What the supplier charged, in integer MINOR units — 450000 is 4 500,00 DZD. Null until the job is priced, and it stays null for a completion that carried no charge, which is a real outcome and not missing data.',
        },
        currency: { type: 'string', minLength: 3, maxLength: 3, nullable: true, example: 'DZD' },
        chargedAt: {
          type: 'string',
          format: 'date-time',
          nullable: true,
          description: 'When the amount was stated, which can be after the completion.',
        },
      },
    },
    Devis: {
      type: 'object',
      description:
        'What the workshop says the job will cost. `amountMinor` is TTC — the figure the customer agrees to — and the same number becomes the facture total if the job completes at the quoted price.',
      properties: {
        amountMinor: { type: 'integer', example: 450000 },
        currency: { type: 'string', example: 'DZD' },
        note: { type: 'string', nullable: true, description: 'What the workshop will do for the money.' },
        quotedAt: { type: 'string', format: 'date-time' },
        expiresAt: {
          type: 'string',
          format: 'date-time',
          description: 'After this the booking sweeps to `expired` and the slot is freed.',
        },
        rushSurchargeMinor: {
          type: 'integer',
          nullable: true,
          description:
            'The part of the total that is the rush surcharge. **Included in** `amountMinor`, not added to it — it is stated separately so the customer can see what their hurry cost.',
        },
      },
    },
    SupplierReservation: {
      allOf: [
        { $ref: '#/components/schemas/Reservation' },
        {
          type: 'object',
          description:
            'A booking as the SUPPLIER sees it: the same row, plus who is bringing which car. Both blocks are null when unknown - a service that needs no vehicle has none, and an account that was never asked for a name has none. Render a null as "unknown"; do NOT substitute the account id, which is what produced "Client - 4ab5bb55" on the booking card.',
          properties: {
            customer: {
              type: 'object',
              nullable: true,
              properties: {
                accountId: { type: 'string', format: 'uuid' },
                name: { type: 'string', nullable: true, example: 'Riyad Benali' },
                phone: { type: 'string', nullable: true, example: '+213…' },
              },
            },
            vehicle: {
              type: 'object',
              nullable: true,
              description: 'Resolved owner-scoped on the client named on the booking, so a supplier can only ever see a car that was booked in with them.',
              properties: {
                id: { type: 'string', format: 'uuid' },
                name: { type: 'string', nullable: true },
                brand: { type: 'string', nullable: true, example: 'Kia' },
                model: { type: 'string', nullable: true, example: 'Picanto' },
                year: { type: 'integer', nullable: true, example: 2010 },
                vin: { type: 'string', nullable: true },
                plate: { type: 'string', nullable: true },
                mileageKm: { type: 'integer', nullable: true },
              },
            },
          },
        },
      ],
    },
    Listing: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        sellerAccountId: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid', nullable: true },
        title: { type: 'string', example: 'Renault Clio IV 2018' },
        brand: { type: 'string', nullable: true },
        model: { type: 'string', nullable: true },
        year: { type: 'integer', nullable: true },
        mileageKm: { type: 'integer', nullable: true },
        amount: { allOf: [ref('Money')], nullable: true },
        description: { type: 'string', nullable: true },
        photoUrls: {
          type: 'array',
          items: { type: 'string' },
          description:
            'URLs that load, signed from `photos` and good for about an hour, followed by any absolute URL an older client stored. Re-read the listing, or re-sign `photos` through POST /v1/media/downloads.',
        },
        photos: {
          type: 'array',
          items: ref('MediaRef'),
          description: 'The durable references behind the URLs above.',
        },
        city: { type: 'string', nullable: true, example: 'Alger' },
        country: { type: 'string', nullable: true, example: 'DZ' },
        status: {
          type: 'string',
          enum: ['draft', 'published', 'pending_review', 'sold', 'withdrawn'],
        },
        createdAt: { type: 'string', format: 'date-time' },
        fuelType: {
          type: 'string',
          enum: ['essence', 'diesel', 'gpl', 'hybrid', 'electric'],
          nullable: true,
        },
        transmission: { type: 'string', enum: ['manual', 'automatic'], nullable: true },
        bodyType: {
          type: 'string',
          enum: [
            'citadine',
            'berline',
            'break',
            'suv',
            'monospace',
            'utilitaire',
            'coupe',
            'cabriolet',
            'pickup',
          ],
          nullable: true,
        },
        colour: { type: 'string', nullable: true },
        doors: { type: 'integer', nullable: true },
        engineHp: { type: 'integer', nullable: true },
        condition: { type: 'string', enum: ['new', 'used', 'damaged'], nullable: true },
        isCustomsCleared: {
          type: 'boolean',
          nullable: true,
          description:
            'Dedouanee. Null means the seller did not say, which is NOT the same as no — render the three cases differently.',
        },
        papersInOrder: { type: 'boolean', nullable: true },
        ownerCount: { type: 'integer', nullable: true },
        accidentFree: { type: 'boolean', nullable: true },
        acceptsOffers: {
          type: 'boolean',
          description:
            'Whether this listing takes offers. Safe to show anyone — it says bidding is open without saying what would be accepted.',
        },
        sellerVerified: {
          type: 'boolean',
          nullable: true,
          description:
            'The verified badge. **Null for a private seller**, and that is the honest answer — an individual is not assessed. Do NOT render null as "unverified"; it reads as a warning about somebody we never looked at.',
        },
        sellerRating: {
          type: 'number',
          nullable: true,
          example: 4.6,
          description: 'Null for a private seller, and for a business with no reviews yet.',
        },
        sellerRatingCount: { type: 'integer', nullable: true },
        offerRange: {
          allOf: [ref('OfferRange')],
          nullable: true,
          description: 'Owner view only. Absent from every public read.',
        },
        pendingBidCount: { type: 'integer', description: 'Owner view only.' },
      },
    },
    OfferRange: {
      type: 'object',
      description:
        'The seller acceptance range. **Present only in the owner own view.** A buyer who learns the floor bids exactly the floor, so this never appears on a public read.',
      properties: {
        min: { allOf: [ref('Money')], description: 'The least the seller would consider.' },
        max: {
          allOf: [ref('Money')],
          nullable: true,
          description: 'The top of what they hoped for. Null means anything from the floor up.',
        },
      },
    },
    Bid: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        listingId: { type: 'string', format: 'uuid' },
        buyerAccountId: { type: 'string', format: 'uuid' },
        amount: ref('Money'),
        message: { type: 'string', nullable: true },
        status: {
          type: 'string',
          enum: ['pending', 'accepted', 'declined', 'withdrawn', 'superseded'],
          description:
            '`superseded` means this buyer raised their offer — the newer one replaced it.',
        },
        standing: {
          type: 'string',
          enum: ['below_range', 'in_range', 'above_range'],
          description:
            'Where it fell against the range when it was placed. **Returned to the seller only** — telling a buyer their offer was below range hands them the floor by bisection. Recorded at placement, so moving the range later does not rewrite it.',
        },
        declineReason: { type: 'string', nullable: true },
        decidedAt: { type: 'string', format: 'date-time', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    NearbySupplier: {
      type: 'object',
      properties: {
        supplierId: { type: 'string', format: 'uuid' },
        verticalKey: { type: 'string', example: 'parts' },
        name: { type: 'string' },
        categoryKeys: { type: 'array', items: { type: 'string' } },
        distanceM: { type: 'integer', example: 1240 },
      },
    },
    DirectorySupplier: {
      type: 'object',
      properties: {
        supplierId: { type: 'string', format: 'uuid' },
        verticalKey: { type: 'string', example: 'garage' },
        name: { type: 'string', example: 'Garage Central' },
        categoryKeys: { type: 'array', items: { type: 'string' } },
        city: { type: 'string', nullable: true, example: 'Alger' },
        country: { type: 'string', nullable: true, example: 'DZ' },
        rating: { type: 'number', nullable: true, example: 4.6 },
        ratingCount: { type: 'integer', example: 42 },
        isVerified: { type: 'boolean', description: 'The badge. Awarded by JustGo.' },
        distanceM: {
          type: 'integer',
          nullable: true,
          description: 'Present only when the query supplied lat/lng.',
        },
      },
    },
    DirectoryPage: {
      type: 'object',
      properties: {
        items: { type: 'array', items: ref('DirectorySupplier') },
        nextCursor: {
          type: 'string',
          nullable: true,
          description: 'Pass back as cursor. Null on the last page.',
        },
      },
    },
    Product: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid' },
        tecdocArticleId: { type: 'integer', nullable: true },
        name: { type: 'string', example: 'Plaquettes de frein avant' },
        reference: { type: 'string', nullable: true, example: 'BP-1234' },
        categoryKey: { type: 'string', nullable: true },
        amount: { allOf: [ref('Money')], nullable: true },
        quantity: { type: 'integer', example: 12 },
        isDeal: { type: 'boolean' },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    ServiceOffer: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        supplierId: { type: 'string', format: 'uuid' },
        serviceTypeKey: { type: 'string', example: 'oil_change' },
        name: { type: 'string', example: 'Vidange + filtre' },
        description: { type: 'string', nullable: true },
        amount: { allOf: [ref('Money')], nullable: true },
        durationMins: { type: 'integer', nullable: true, example: 45 },
        active: { type: 'boolean' },
      },
    },
    ServiceType: {
      type: 'object',
      properties: {
        key: { type: 'string', example: 'oil_change' },
        verticalKey: { type: 'string', example: 'garage' },
        label: {
          type: 'object',
          properties: { en: { type: 'string' }, fr: { type: 'string' }, ar: { type: 'string' } },
        },
      },
    },
    SignedUpload: {
      type: 'object',
      description:
        'PUT the bytes to uploadUrl, then send path back on the resource that uses it. Persist the PATH, never the URL — the URL expires.',
      properties: {
        uploadUrl: { type: 'string', description: 'Pre-signed PUT target. Short-lived.' },
        path: { type: 'string', example: 'ACCOUNT_ID/1739357000_front.jpg' },
        token: {
          type: 'string',
          description: 'The opaque token embedded in uploadUrl, for clients that need it separately.',
        },
        expiresInSeconds: { type: 'integer', example: 3600 },
      },
    },
    RegistrationDraft: {
      type: 'object',
      description:
        'OCR result, NEVER auto-committed — the client confirms it before a vehicle is created.',
      properties: {
        brand: { type: 'string', nullable: true },
        model: { type: 'string', nullable: true },
        year: { type: 'integer', nullable: true },
        vin: { type: 'string', nullable: true },
        plate: { type: 'string', nullable: true },
        confidence: { type: 'number', nullable: true, example: 0.82 },
      },
    },
    Message: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        conversationId: { type: 'string', format: 'uuid' },
        senderAccountId: { type: 'string', format: 'uuid' },
        kind: { type: 'string', enum: ['text', 'photo', 'voice'] },
        body: { type: 'string', nullable: true, description: 'Text content. Null for photo/voice.' },
        attachmentBucket: { type: 'string', nullable: true, example: 'message-attachments' },
        attachmentPath: { type: 'string', nullable: true },
        durationMs: { type: 'integer', nullable: true, description: 'Voice notes only.' },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    MessagePage: {
      type: 'object',
      properties: {
        items: { type: 'array', items: ref('Message') },
        nextCursor: { type: 'string', nullable: true },
      },
    },
    Conversation: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        contextType: {
          type: 'string',
          enum: ['listing', 'request', 'order'],
          nullable: true,
          description: 'What the conversation is about, if anything.',
        },
        contextId: { type: 'string', format: 'uuid', nullable: true },
        subject: { type: 'string', nullable: true },
        participants: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              accountId: { type: 'string', format: 'uuid' },
              supplierId: {
                type: 'string',
                format: 'uuid',
                nullable: true,
                description: 'Set when this participant takes part as a business.',
              },
              lastReadAt: { type: 'string', format: 'date-time', nullable: true },
            },
          },
        },
        lastMessage: { allOf: [ref('Message')], nullable: true },
        unreadCount: { type: 'integer', example: 3 },
        lastMessageAt: { type: 'string', format: 'date-time', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    Document: {
      type: 'object',
      description:
        'A sealed PDF. The bytes sit in a private bucket exactly as signed; sha256 and the Ed25519 signature are over those bytes.',
      properties: {
        id: { type: 'string', format: 'uuid' },
        type: {
          type: 'string',
          enum: [
            'reservation_confirmation',
            'quotation',
            'purchase_order',
            'invoice',
            'credit_note',
            'receipt',
          ],
        },
        number: {
          type: 'string',
          example: 'FA-2026-000001',
          description: 'Gapless per series and year. This is the reference a human quotes.',
        },
        subjectType: { type: 'string', example: 'order' },
        subjectId: { type: 'string', format: 'uuid' },
        issuedToAccountId: { type: 'string', format: 'uuid', nullable: true },
        supplierId: { type: 'string', format: 'uuid', nullable: true },
        status: { type: 'string', enum: ['issued', 'void'] },
        sha256: {
          type: 'string',
          description:
            'Hex digest of the stored PDF bytes. NOT the value printed on the document — a file hash cannot appear inside the file it describes. Use it with POST /v1/documents/verify/{fingerprint} to check a copy you hold.',
        },
        contentHash: {
          type: 'string',
          nullable: true,
          description:
            'The fingerprint PRINTED on the document and carried by its QR: SHA-256 over the content (number, type, issue instant, chain position, payload). Unique per document, enforced by a unique index, so two documents that say exactly the same thing still differ. This is the key the verify endpoints resolve. null only on documents issued before 2026-11-09, which carry their number instead.',
        },
        algo: { type: 'string', example: 'ed25519' },
        keyId: { type: 'string', example: 'k1' },
        signatureFormat: { type: 'string', enum: ['detached', 'embedded'] },
        byteSize: { type: 'integer', example: 3001 },
        issuedAt: { type: 'string', format: 'date-time' },
        voidedAt: { type: 'string', format: 'date-time', nullable: true },
        voidReason: { type: 'string', nullable: true },
      },
    },
    VerificationResult: {
      type: 'object',
      description:
        'RENDER `verdict`, OR `message`. Do not render `authentic` on its own: it describes OUR sealed copy, not the caller page, so a fingerprint copied onto a forged page returns authentic=true and a UI showing only that boolean puts a tick on a forgery. Authenticity and validity are also separate - a voided document is still authentic, it simply no longer stands.',
      properties: {
        found: { type: 'boolean' },
        verdict: {
          type: 'string',
          enum: [
            'not_found',
            'compromised',
            'file_matches',
            'file_altered',
            'exists_unchecked',
            'void',
          ],
          description:
            'The single answer, decided server-side. `file_matches` is the only unqualified pass. `exists_unchecked` means a real document has that fingerprint and nothing was supplied to compare against it - show the `content` block and ask the holder to compare, or to upload their file. `compromised` is our problem, not the holder one.',
        },
        authentic: {
          type: 'boolean',
          description:
            'OUR stored bytes are intact and their signature verifies. Says nothing about the caller document.',
        },
        matchesSuppliedFile: {
          type: 'boolean',
          description: 'Present only when a file was uploaded: whether its bytes are identical.',
        },
        content: {
          type: 'object',
          description:
            'What the genuine document SAYS, returned only on a fingerprint lookup (never against a document number, which is sequential and would let anyone walk a business turnover). This is the defence against a copied code: show these figures next to the paper, and a page whose total disagrees is not this document.',
          properties: {
            totalMinor: { type: 'integer', nullable: true, example: 600000 },
            currency: { type: 'string', nullable: true, example: 'DZD' },
            issuedOn: { type: 'string', example: '2026-11-09' },
            issuer: { type: 'string', nullable: true, example: 'SARL Pieces Auto Alger' },
            lineCount: { type: 'integer', nullable: true, example: 3 },
            fields: {
              type: 'array',
              description:
                'The document label/value lines, as printed. What a confirmation offers instead of a total: service, appointment, car. Show them next to the paper.',
              items: {
                type: 'object',
                properties: { label: { type: 'string' }, value: { type: 'string' } },
              },
            },
          },
        },
        subject: {
          type: 'object',
          description:
            'WHAT THE DOCUMENT IS ABOUT, so a scan can navigate there instead of stopping at a verdict. `{ type: "reservation", id }` routes to GET /v1/supplier/reservations/{id}. Fingerprint lookups only. It is a pointer, not an authorisation - following it still needs a token the owning endpoint accepts.',
          properties: {
            type: { type: 'string', example: 'reservation' },
            id: { type: 'string', format: 'uuid' },
          },
        },
        number: { type: 'string', example: 'FA-2026-000001' },
        type: { type: 'string' },
        status: { type: 'string', enum: ['issued', 'void'] },
        issuedAt: { type: 'string', format: 'date-time' },
        voidedAt: { type: 'string', format: 'date-time', nullable: true },
        voidReason: { type: 'string', nullable: true },
        message: { type: 'string' },
      },
    },
    PublicKeys: {
      type: 'object',
      description:
        'Publishing these is what makes a signature evidence rather than our own assertion. Retired keys stay listed so historical documents keep verifying.',
      properties: {
        algo: { type: 'string', example: 'ed25519' },
        keys: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              keyId: { type: 'string', example: 'k1' },
              publicKey: { type: 'string', description: 'Base64, raw 32-byte Ed25519 public key.' },
              retired: { type: 'boolean' },
            },
          },
        },
      },
    },
    PostMedia: {
      type: 'object',
      description:
        'An image or video on a post. `url` is what you render; (bucket, path) is the durable reference behind it.',
      properties: {
        id: { type: 'string', format: 'uuid' },
        kind: { type: 'string', enum: ['photo', 'video'] },
        bucket: { type: 'string', example: 'post-media' },
        path: { type: 'string' },
        url: {
          type: 'string',
          nullable: true,
          description:
            'Signed when the post is read, and good for about an hour — put it straight in an <img>. null means the object is gone from storage; show the post without it. To refresh without re-reading the post, send (bucket, path) to POST /v1/media/downloads.',
        },
        urlExpiresAt: { type: 'string', format: 'date-time', nullable: true },
        durationMs: { type: 'integer', nullable: true, description: 'Video only.' },
        ordinal: {
          type: 'integer',
          description: 'Render order. The gallery sequence is part of the content.',
        },
      },
    },
    Post: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        authorAccountId: {
          type: 'string',
          format: 'uuid',
          description: 'Who actually pressed post. Always set.',
        },
        authorSupplierId: {
          type: 'string',
          format: 'uuid',
          nullable: true,
          description:
            'The business they pressed it on behalf of, if any. Render the business badge from this and keep the account for accountability.',
        },
        body: { type: 'string', nullable: true },
        kind: {
          type: 'string',
          enum: ['announcement', 'promotion', 'arrival', 'job'],
          description:
            'The chip on the card. Defaults to announcement, which is what every post was before kinds existed.',
        },
        media: { type: 'array', items: ref('PostMedia') },
        likeCount: { type: 'integer' },
        commentCount: { type: 'integer' },
        shareCount: { type: 'integer' },
        likedByMe: {
          type: 'boolean',
          description: 'Per-caller — drives the filled heart without a second request.',
        },
        pinnedAt: {
          type: 'string',
          format: 'date-time',
          nullable: true,
          description:
            'Set while this post is pinned to the top of its author page. One per business, one per person.',
        },
        status: { type: 'string', enum: ['published', 'removed'] },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    PostPage: {
      type: 'object',
      properties: {
        items: { type: 'array', items: ref('Post') },
        nextCursor: { type: 'string', nullable: true },
      },
    },
    Comment: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        postId: { type: 'string', format: 'uuid' },
        authorAccountId: { type: 'string', format: 'uuid' },
        authorSupplierId: { type: 'string', format: 'uuid', nullable: true },
        body: { type: 'string' },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    CommentPage: {
      type: 'object',
      properties: {
        items: { type: 'array', items: ref('Comment') },
        nextCursor: { type: 'string', nullable: true },
      },
    },
    CaseAttachment: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        bucket: { type: 'string', example: 'part-photos' },
        path: { type: 'string' },
        uploadedByAccountId: { type: 'string', format: 'uuid' },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    CaseMessage: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        caseId: { type: 'string', format: 'uuid' },
        authorAccountId: { type: 'string', format: 'uuid' },
        authorRole: {
          type: 'string',
          enum: ['claimant', 'respondent', 'ops'],
          description:
            'Recorded at the time, never re-derived — an account can lose a supplier scope, and a thread must not rewrite its own history.',
        },
        body: { type: 'string' },
        internal: {
          type: 'boolean',
          description: 'Ops-only note. Never present in a claimant or respondent response.',
        },
        createdAt: { type: 'string', format: 'date-time' },
      },
    },
    Case: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        reference: {
          type: 'string',
          example: 'RCL-2026-000123',
          description: 'What a human quotes on the phone. Unique, readable, not gapless.',
        },
        claimantAccountId: { type: 'string', format: 'uuid' },
        respondentSupplierId: {
          type: 'string',
          format: 'uuid',
          nullable: true,
          description: 'Null when the complaint is against the platform rather than a business.',
        },
        subjectType: {
          type: 'string',
          enum: ['order', 'reservation', 'assistance', 'listing', 'quote'],
          nullable: true,
        },
        subjectId: { type: 'string', format: 'uuid', nullable: true },
        category: {
          type: 'string',
          enum: [
            'not_delivered',
            'wrong_part',
            'damaged',
            'quality',
            'overcharged',
            'no_show',
            'behaviour',
            'other',
          ],
        },
        title: { type: 'string' },
        body: { type: 'string' },
        status: {
          type: 'string',
          enum: ['open', 'under_review', 'resolved', 'rejected', 'withdrawn'],
          description:
            'resolved and rejected are distinct on purpose: "we fixed it" and "we did not agree" are the two things a complaint history has to tell apart.',
        },
        resolution: {
          type: 'string',
          nullable: true,
          description: 'Always set on resolved and rejected — a closed case must say why.',
        },
        attachments: { type: 'array', items: ref('CaseAttachment') },
        messageCount: { type: 'integer', description: 'Excludes internal ops notes.' },
        closedAt: { type: 'string', format: 'date-time', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
      },
    },
    CasePage: {
      type: 'object',
      properties: {
        items: { type: 'array', items: ref('Case') },
        nextCursor: { type: 'string', nullable: true },
      },
    },
    DriverDocument: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        kind: { type: 'string', enum: ['licence_front', 'licence_back', 'selfie', 'id_card'] },
        bucket: { type: 'string', example: 'driver-documents' },
        path: { type: 'string' },
        uploadedAt: { type: 'string', format: 'date-time' },
      },
    },
    DriverAvailability: {
      type: 'object',
      properties: {
        isOnline: { type: 'boolean' },
        lat: { type: 'number', nullable: true },
        lng: { type: 'number', nullable: true },
        lastSeenAt: {
          type: 'string',
          format: 'date-time',
          description:
            'Treat a stale heartbeat as offline whatever isOnline says — an app killed by the OS never gets to set it false.',
        },
      },
    },
    Driver: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        accountId: { type: 'string', format: 'uuid' },
        supplierId: {
          type: 'string',
          format: 'uuid',
          nullable: true,
          description: 'The business they drive for. Null for an independent operator.',
        },
        fullName: { type: 'string' },
        phone: { type: 'string', nullable: true },
        licenceNumber: { type: 'string', nullable: true },
        licenceExpiresOn: {
          type: 'string',
          format: 'date',
          nullable: true,
          description: 'A date, not an instant — a licence expires on a day.',
        },
        status: {
          type: 'string',
          enum: ['draft', 'pending_review', 'verified', 'rejected', 'suspended'],
          description:
            'rejected means never accepted; suspended means accepted and no longer trusted.',
        },
        decisionReason: {
          type: 'string',
          nullable: true,
          description: 'Always set on rejected and suspended. Show it — it is what to fix.',
        },
        decidedAt: { type: 'string', format: 'date-time', nullable: true },
        verifiedAt: { type: 'string', format: 'date-time', nullable: true },
        documents: { type: 'array', items: ref('DriverDocument') },
        availability: { allOf: [ref('DriverAvailability')], nullable: true },
        missingDocuments: {
          type: 'array',
          items: { type: 'string' },
          description: 'Kinds still needed before submit will be accepted. Drive the wizard off this.',
        },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
      },
    },
    VehicleType: {
      type: 'object',
      properties: {
        kType: { type: 'integer' },
        manufacturer: { type: 'string' },
        model: { type: 'string' },
        typeName: { type: 'string' },
        fromYear: { type: 'integer', nullable: true },
        toYear: { type: 'integer', nullable: true },
        powerKw: { type: 'integer', nullable: true },
        fuel: { type: 'string', nullable: true },
      },
    },
  };
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const listOf = (name: string) => ({
  type: 'object',
  properties: { items: { type: 'array', items: ref(name) } },
});
const errors = (): Record<string, unknown> => {
  const envelope = { 'application/json': { schema: ref('ErrorEnvelope') } };
  return {
    '400': { description: 'Validation error', content: envelope },
    '401': { description: 'Unauthenticated', content: envelope },
    '403': { description: 'Forbidden', content: envelope },
    '404': { description: 'Not found', content: envelope },
    '409': { description: 'Conflict / illegal state transition', content: envelope },
    '422': { description: 'Business rule violated', content: envelope },
  };
};

/** Attach request/response schemas + examples to specific operations. */
function enrich(doc: OpenAPIObject): void {
  const paths = doc.paths as Record<string, Record<string, Record<string, unknown>>>;
  const set = (path: string, method: string, spec: Record<string, unknown>) => {
    const op = paths[path]?.[method];
    if (op) Object.assign(op, spec);
  };
  const body = (schema: unknown, example?: unknown) => ({
    required: true,
    content: { 'application/json': { schema, ...(example ? { example } : {}) } },
  });
  const ok = (schema: unknown) => ({
    '200': { description: 'OK', content: { 'application/json': { schema } } },
  });

  set('/v1/auth/session', 'post', {
    tags: ['Auth'],
    summary: 'Exchange a GoTrue token for a JustGo session token',
    description: [
      'Call this straight after sign-in and again after every GoTrue refresh.',
      '',
      'Omit the body (or send `{"scope":"client"}`) for a client session.',
      'The Supplier app sends `{"scope":"supplier"}` — which auto-selects when',
      'the account acts for exactly one supplier — or names one explicitly with',
      '`{"supplierId":"…"}`. Scoping is opt-in: owning a supplier never',
      'silently turns a client session into a supplier one.',
      '',
      'Self-provisioning: a brand-new GoTrue user gets their account row here,',
      'so calling `GET /v1/me` first is not required.',
      '',
      '`expiresIn` is the lesser of `SESSION_TOKEN_TTL_SECONDS` and the',
      'remaining life of the token you exchanged.',
    ].join('\n'),
    requestBody: {
      required: false,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              scope: { type: 'string', enum: ['client', 'supplier'] },
              supplierId: { type: 'string', format: 'uuid' },
              branchId: { type: 'string', format: 'uuid' },
            },
          },
          example: { scope: 'supplier' },
        },
      },
    },
    responses: { ...ok(ref('Session')), ...errors() },
  });

  set('/v1/me', 'get', {
    tags: ['Me'],
    summary: 'Get (and self-provision) the current account',
    responses: { ...ok(ref('Account')), ...errors() },
  });
  set('/v1/catalogue/countries', 'get', {
    tags: ['Catalogue'],
    summary: 'Countries, with dial codes',
    description:
      '**Public** — a sign-up form needs this before anybody has an account. Ordered with the default first. Stop shipping a hardcoded list in the app: adding a country here is an INSERT, not a release.',
    responses: { ...ok(listOf('Country')), ...errors() },
  });
  set('/v1/catalogue/wilayas', 'get', {
    tags: ['Catalogue'],
    summary: 'Wilayas, in legal order',
    description:
      '**Public.** The 69 Algerian wilayas with the numbers the law gives them (décret 84-79, extended to 69 by décret présidentiel 26-206 of 25 May 2026). Ordered by code, which is the order they appear in on paperwork — not alphabetically, which makes somebody hunt for 16.\n\n' +
      '`?country=` defaults to `DZ`. A country with no divisions seeded answers an empty list, not an error.',
    parameters: [
      { name: 'country', in: 'query', schema: { type: 'string', minLength: 2, maxLength: 2, default: 'DZ' } },
    ],
    responses: { ...ok(listOf('Wilaya')), ...errors() },
  });
  set('/v1/me/terms', 'post', {
    tags: ['Me'],
    summary: 'Accept a version of the terms',
    description:
      'Records WHICH version this account accepted and WHEN. The version comes from the client because only the client knows which document it actually displayed — a server that assumed "the current one" would record consent to a page the user may never have seen.\n\n' +
      'Idempotent per version: re-sending the same one keeps the original instant. A new version adds a record and leaves the earlier consent standing, because the old consent is still a true fact about the past.',
    requestBody: body(
      {
        type: 'object',
        required: ['version'],
        properties: { version: { type: 'string', minLength: 1, maxLength: 64, example: '2026-12-01' } },
      },
      { version: '2026-12-01' },
    ),
    responses: { ...ok(ref('TermsAcceptance')), ...errors() },
  });
  set('/v1/me/terms', 'get', {
    tags: ['Me'],
    summary: 'What this account has accepted',
    description:
      'Newest first. Compare against the version you are about to show: if it is not in here, ask for consent.',
    responses: { ...ok(listOf('TermsAcceptance')), ...errors() },
  });
  set('/v1/me/notification-access', 'get', {
    tags: ['Me'],
    summary: 'May this account be shown its notifications?',
    description:
      'The client app hides notifications when any of the account’s cars has not had its mileage stated for 30 days. This is the same answer computed server-side, where a client cannot skip it, and it names the car that caused the lock so the app can open that car rather than a list.\n\n' +
      'Locked if **any** vehicle is overdue; an account with no vehicles is never locked. Because it is computed from database state on every call, it clears on every device at once the moment a valid reading is saved — there is no per-device state.\n\n' +
      'READABLE WHILE LOCKED, deliberately: this is what tells the app why it is locked.',
    responses: { ...ok(ref('NotificationAccess')), ...errors() },
  });
  set('/v1/admin/accounts/{id}/vehicle-limit', 'patch', {
    tags: ['Ops'],
    summary: 'Raise or lower how many cars an account may hold',
    description:
      'The product ships "one car per account for now, paywall later". This is how support lifts it — for a second car, a small fleet, or a comp — without a deploy.\n\n' +
      '`vehicleLimit: null` is UNLIMITED, and has to be expressible: staff and demo accounts hold it, and no number means "no ceiling". `0` blocks any car at all, which is a different state from unlimited.\n\n' +
      '**Lowering never removes cars already owned.** The limit binds the NEXT one; an account over its new limit keeps everything it has and simply cannot add more. Taking somebody’s cars away because a plan changed is not something this does.\n\n' +
      'Gated on `support.account.entitlements`, not `platform.admin`: changing a car allowance should not require the power to void documents and suspend businesses. `reason` is required and goes to the log.',
    parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
    requestBody: body(
      {
        type: 'object',
        required: ['vehicleLimit', 'reason'],
        properties: {
          vehicleLimit: {
            type: 'integer',
            minimum: 0,
            maximum: 1000,
            nullable: true,
            example: 3,
            description: '`null` = unlimited. `0` = may hold none.',
          },
          reason: { type: 'string', minLength: 3, maxLength: 500 },
        },
      },
      { vehicleLimit: 3, reason: 'Fleet of three, confirmed by phone (ticket 5120)' },
    ),
    responses: { ...ok(ref('Account')), ...errors() },
  });
  set('/v1/admin/vehicles/{id}/mileage', 'patch', {
    tags: ['Ops'],
    summary: 'Correct an odometer (support)',
    description:
      'Owners cannot lower a reading, so a fat-fingered 150 000 is permanent from their side — this is how the support desk honours the app’s own “contact JustGo Support”.\n\n' +
      'Gated on `support.mileage.override` rather than `platform.admin`: fixing an odometer should not require the ability to void documents and suspend businesses. May set a LOWER value. Writes a history row with `source: "support"` and the operator’s account id, and does **not** touch `mileageUpdatedAt` — a correction fixes the number without handing the user 30 days they never earned.',
    parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
    requestBody: body(
      {
        type: 'object',
        required: ['mileageKm', 'reason'],
        properties: {
          mileageKm: { type: 'integer', minimum: 0, example: 15000 },
          reason: {
            type: 'string',
            minLength: 3,
            maxLength: 500,
            description:
              'Required. Lowering a recorded odometer is the most abusable write in this module, so every one of them carries a stated cause against the operator’s account id.',
          },
        },
      },
      { mileageKm: 15000, reason: 'Client typed 150000 instead of 15000 (ticket 4471)' },
    ),
    responses: { ...ok(ref('Vehicle')), ...errors() },
  });
  set('/v1/me', 'put', {
    tags: ['Me'],
    summary: 'Update the current profile',
    requestBody: body({
      type: 'object',
      properties: {
        firstName: { type: 'string' },
        familyName: { type: 'string' },
        phone: { type: 'string' },
        locale: { type: 'string', enum: ['en', 'es', 'fr'] },
      },
    }),
    responses: { ...ok(ref('Account')), ...errors() },
  });

  set('/v1/requests', 'post', {
    tags: ['Client · Requests'],
    summary: 'Submit a part request (fans out to suppliers)',
    requestBody: body(
      {
        type: 'object',
        required: ['strategy'],
        properties: {
          vehicleId: { type: 'string', format: 'uuid' },
          tecdocArticleId: { type: 'integer' },
          categoryKey: { type: 'string' },
          freeText: { type: 'string' },
          photoUrl: { type: 'string' },
          quantity: { type: 'integer' },
          strategy: { type: 'string', enum: ['all', 'single'] },
          targetSupplierId: { type: 'string', format: 'uuid' },
          expiresInMinutes: { type: 'integer' },
        },
      },
      { strategy: 'all', categoryKey: 'braking', tecdocArticleId: 1001, quantity: 2 },
    ),
    responses: { ...ok(ref('PartRequest')), ...errors() },
  });
  set('/v1/requests', 'get', {
    tags: ['Client · Requests'],
    summary: 'List my requests',
    responses: { ...ok(listOf('PartRequest')), ...errors() },
  });
  set('/v1/requests/{id}', 'get', {
    tags: ['Client · Requests'],
    summary: 'Get one of my requests with its quotes',
    responses: { ...ok(ref('PartRequest')), ...errors() },
  });
  set('/v1/requests/{id}', 'delete', {
    tags: ['Client · Requests'],
    summary: 'Cancel a request',
    responses: { ...ok(ref('PartRequest')), ...errors() },
  });
  set('/v1/quotes/{id}/accept', 'post', {
    tags: ['Client · Requests'],
    summary: 'Accept a quote (creates an order, closes the rest)',
    responses: { ...ok(ref('PartRequest')), ...errors() },
  });
  set('/v1/quotes/{id}/refuse', 'post', {
    tags: ['Client · Requests'],
    summary: 'Refuse a quote',
    responses: { ...ok(ref('PartRequest')), ...errors() },
  });

  set('/v1/supplier', 'post', {
    tags: ['Supplier · Business'],
    summary: 'Register a supplier business',
    responses: { ...ok(ref('Supplier')), ...errors() },
  });
  set('/v1/supplier/profile', 'get', {
    tags: ['Supplier · Business'],
    summary: 'My supplier profile',
    responses: { ...ok(ref('Supplier')), ...errors() },
  });
  set('/v1/supplier/requests', 'get', {
    tags: ['Supplier · Inbox'],
    summary: 'Quote inbox (requests targeting me)',
    responses: { ...ok(listOf('Quote')), ...errors() },
  });
  set('/v1/supplier/requests/{quoteId}/quote', 'post', {
    tags: ['Supplier · Inbox'],
    summary: 'Answer with a price',
    requestBody: body(
      { type: 'object', required: ['amount'], properties: { amount: ref('Money') } },
      { amount: { amountMinor: 9500, currency: 'EUR' } },
    ),
    responses: { ...ok(ref('Quote')), ...errors() },
  });
  set('/v1/supplier/requests/{quoteId}/alternative', 'post', {
    tags: ['Supplier · Inbox'],
    summary: 'Offer an alternative part',
    requestBody: body({
      type: 'object',
      required: ['altName'],
      properties: {
        altName: { type: 'string' },
        altReference: { type: 'string' },
        altTecdocArticleId: { type: 'integer' },
        amount: ref('Money'),
      },
    }),
    responses: { ...ok(ref('Quote')), ...errors() },
  });
  set('/v1/supplier/requests/{quoteId}/reject', 'post', {
    tags: ['Supplier · Inbox'],
    summary: 'Reject a request',
    responses: { ...ok(ref('Quote')), ...errors() },
  });

  set('/v1/orders', 'get', {
    tags: ['Orders'],
    summary: 'List orders (client’s, or supplier’s when supplier-scoped)',
    responses: { ...ok(listOf('Order')), ...errors() },
  });
  set('/v1/orders/{id}', 'get', {
    tags: ['Orders'],
    summary: 'Get an order',
    responses: { ...ok(ref('Order')), ...errors() },
  });
  set('/v1/orders/{id}/fulfilment', 'patch', {
    tags: ['Orders'],
    summary: 'Choose fulfilment (install requires a workshop)',
    responses: { ...ok(ref('Order')), ...errors() },
  });

  set('/v1/notifications', 'get', {
    tags: ['Notifications'],
    summary: 'Notification feed + unread count',
    responses: {
      '200': {
        description: 'OK',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                items: { type: 'array', items: ref('Notification') },
                unread: { type: 'integer' },
              },
            },
          },
        },
      },
      ...errors(),
    },
  });
  set('/v1/notifications/{id}/read', 'patch', {
    tags: ['Notifications'],
    summary: 'Mark a notification read',
    responses: { ...ok({ type: 'object', properties: { ok: { type: 'boolean' } } }), ...errors() },
  });
  set('/v1/devices', 'post', {
    tags: ['Notifications'],
    summary: 'Register an FCM device token',
    requestBody: body({
      type: 'object',
      required: ['fcmToken'],
      properties: {
        fcmToken: { type: 'string' },
        platform: { type: 'string', enum: ['android', 'ios', 'web'] },
      },
    }),
    responses: { ...ok({ type: 'object', properties: { ok: { type: 'boolean' } } }), ...errors() },
  });

  set('/v1/catalogue/vehicles/resolve', 'get', {
    tags: ['Catalogue'],
    summary: 'Resolve a vehicle to KType candidates',
    responses: { ...ok(listOf('VehicleType')), ...errors() },
  });
  set('/v1/catalogue/assembly-groups', 'get', {
    tags: ['Catalogue'],
    summary: 'Assembly groups for a KType',
    responses: { ...ok(listOf('AssemblyGroup')), ...errors() },
  });
  set('/v1/catalogue/articles', 'get', {
    tags: ['Catalogue'],
    summary: 'Search articles (KType/group/OE/text)',
    responses: { ...ok(listOf('ArticleRef')), ...errors() },
  });
  set('/v1/catalogue/articles/{id}', 'get', {
    tags: ['Catalogue'],
    summary: 'Article detail',
    responses: { ...ok(ref('ArticleRef')), ...errors() },
  });
  set('/v1/catalogue/cross-refs', 'get', {
    tags: ['Catalogue'],
    summary: 'Cross-references (Find Best Alternative)',
    responses: { ...ok(listOf('ArticleRef')), ...errors() },
  });

  set('/v1/orders/{id}/status', 'patch', {
    tags: ['Supplier · Business'],
    summary: 'Advance the order',
    description:
      'Supplier side only, and requires a supplier-scoped token. `confirm` -> `start` -> `complete`, in that order; the state machine returns **409 ILLEGAL_ORDER_TRANSITION** for anything else. **`complete` is what issues the facture** — see Documents. Cancelling has its own endpoint and its own permission.',
    requestBody: body(
      {
        type: 'object',
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['confirm', 'start', 'complete'],
            description: 'confirm → confirmed, start → in_progress, complete → completed.',
          },
        },
      },
      { action: 'complete' },
    ),
    responses: { ...ok(ref('Order')), ...errors() },
  });
  set('/v1/orders/{id}/cancel', 'post', {
    tags: ['Orders'],
    summary: 'Call the sale off',
    description:
      'Either party may cancel — the buyer changed their mind, or the supplier has no stock after all. A supplier-scoped token cancels as the supplier, anyone else as the buyer. **409** once the order is completed or already cancelled.',
    requestBody: body(
      { type: 'object', properties: { reason: { type: 'string', maxLength: 500 } } },
      { reason: 'Plus besoin de la pièce' },
    ),
    responses: { ...ok(ref('Order')), ...errors() },
  });
  set('/v1/orders/{id}/purchase-order', 'post', {
    tags: ['Documents'],
    summary: 'Bon de commande for this order',
    description:
      'Takes **no body**: the only input is the order id and the server reads what the document says out of its own tables. A document whose contents the caller could dictate would make the signature worthless. Idempotent — a double tap returns the BC that already exists rather than burning a second number out of the gapless BC series.',
    responses: { ...ok(ref('Document')), ...errors() },
  });
  set('/v1/quotes/{id}/document', 'post', {
    tags: ['Documents'],
    summary: 'Devis for a quote you received',
    description:
      'Takes **no body**, for the same reason as the bon de commande. Issued at most once per quote. 404 if the quote is not on one of your own requests.',
    responses: { ...ok(ref('Document')), ...errors() },
  });

  // ── Reclamations ──────────────────────────────────────────────────────
  set('/v1/reclamations', 'post', {
    tags: ['Reclamations'],
    summary: 'File a complaint',
    description:
      'Needs `reclamation.file`, which suppliers hold too — a business is also somebody customer, and a supplier whose own order never arrived needs the same recourse. `respondentSupplierId` is optional: a complaint about the platform itself has no respondent business. Attachments come from `/v1/media/uploads` (`part-photos` or `vehicle-photos`) and must be your own uploads.',
    requestBody: body(
      {
        type: 'object',
        required: ['category', 'title', 'body'],
        properties: {
          category: {
            type: 'string',
            enum: [
              'not_delivered',
              'wrong_part',
              'damaged',
              'quality',
              'overcharged',
              'no_show',
              'behaviour',
              'other',
            ],
          },
          title: { type: 'string', minLength: 1, maxLength: 200 },
          body: { type: 'string', minLength: 1, maxLength: 5000 },
          respondentSupplierId: { type: 'string', format: 'uuid' },
          subjectType: {
            type: 'string',
            enum: ['order', 'reservation', 'assistance', 'listing', 'quote'],
            description: 'Must be sent together with subjectId.',
          },
          subjectId: { type: 'string', format: 'uuid' },
          attachments: {
            type: 'array',
            maxItems: 10,
            items: {
              type: 'object',
              required: ['bucket', 'path'],
              properties: {
                bucket: { type: 'string', enum: ['part-photos', 'vehicle-photos'] },
                path: { type: 'string', maxLength: 300 },
              },
            },
          },
        },
      },
      {
        category: 'wrong_part',
        title: 'Plaquettes reçues ne correspondent pas',
        body: 'La référence livrée est BP-9999 au lieu de BP-1234.',
        subjectType: 'order',
        subjectId: '…',
      },
    ),
    responses: {
      '201': { description: 'Filed', content: { 'application/json': { schema: ref('Case') } } },
      ...errors(),
    },
  });
  set('/v1/reclamations', 'get', {
    tags: ['Reclamations'],
    summary: 'The complaints you may see',
    description:
      'One endpoint, three audiences: a claimant sees their own, a supplier-scoped token sees those against its business, and `platform.admin` sees everything. Separate routes would force the client to know which kind of user it holds.',
    parameters: [
      {
        name: 'status',
        in: 'query',
        schema: {
          type: 'string',
          enum: ['open', 'under_review', 'resolved', 'rejected', 'withdrawn'],
        },
      },
      { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100, default: 20 } },
      { name: 'cursor', in: 'query', schema: { type: 'string' } },
    ],
    responses: { ...ok(ref('CasePage')), ...errors() },
  });
  set('/v1/reclamations/{id}', 'get', {
    tags: ['Reclamations'],
    summary: 'Complaint detail',
    description: '404 if you are not party to it — not 403.',
    responses: { ...ok(ref('Case')), ...errors() },
  });
  set('/v1/reclamations/{id}', 'patch', {
    tags: ['Reclamations'],
    summary: 'Move the complaint',
    description:
      'A claimant may **only** withdraw their own; upholding or dismissing is for the respondent or ops. `resolved` and `rejected` **require** a resolution — a closed complaint that does not say why is worse than an open one. Reopening is deliberately not a transition: a complaint that resurfaces is a new complaint with its own reference, rather than a resolution quietly becoming untrue.',
    requestBody: body(
      {
        type: 'object',
        required: ['status'],
        properties: {
          status: {
            type: 'string',
            enum: ['under_review', 'resolved', 'rejected', 'withdrawn'],
          },
          resolution: { type: 'string', maxLength: 2000 },
        },
      },
      { status: 'resolved', resolution: 'Pièce remplacée, livrée le 2026-10-18.' },
    ),
    responses: { ...ok(ref('Case')), ...errors() },
  });
  set('/v1/reclamations/{id}/messages', 'get', {
    tags: ['Reclamations'],
    summary: 'The thread',
    description: 'Internal ops notes are never returned to a claimant or a respondent.',
    responses: { ...ok(listOf('CaseMessage')), ...errors() },
  });
  set('/v1/reclamations/{id}/messages', 'post', {
    tags: ['Reclamations'],
    summary: 'Add to the thread',
    description:
      'A closed complaint stops accepting messages. `internal: true` is **ops only** — it writes a note neither party can see, so a claimant able to set it would be writing into the case file in a way the supplier cannot answer.',
    requestBody: body(
      {
        type: 'object',
        required: ['body'],
        properties: {
          body: { type: 'string', minLength: 1, maxLength: 5000 },
          internal: { type: 'boolean', default: false },
        },
      },
      { body: 'Nous renvoyons la bonne référence aujourd hui.' },
    ),
    responses: {
      '201': {
        description: 'Posted',
        content: { 'application/json': { schema: ref('CaseMessage') } },
      },
      ...errors(),
    },
  });

  // ── Driver ────────────────────────────────────────────────────────────
  set('/v1/driver', 'post', {
    tags: ['Driver'],
    summary: 'Apply to drive',
    description:
      'Creates the profile, or returns the one this account already has — the verification flow is a wizard a user can re-enter, and re-opening it must not reset a profile already under review. `supplierId` ties the driver to a business; omit it for an independent operator.',
    requestBody: body(
      {
        type: 'object',
        required: ['fullName'],
        properties: {
          fullName: { type: 'string', minLength: 1, maxLength: 160 },
          phone: { type: 'string', maxLength: 32 },
          licenceNumber: { type: 'string', maxLength: 64 },
          licenceExpiresOn: { type: 'string', format: 'date' },
          supplierId: { type: 'string', format: 'uuid' },
        },
      },
      { fullName: 'Karim Benali', licenceExpiresOn: '2031-04-30' },
    ),
    responses: {
      '201': { description: 'Created', content: { 'application/json': { schema: ref('Driver') } } },
      ...errors(),
    },
  });
  set('/v1/driver/me', 'get', {
    tags: ['Driver'],
    summary: 'My driver profile',
    description: 'Drive the verification wizard off `missingDocuments` and `status`.',
    responses: { ...ok(ref('Driver')), ...errors() },
  });
  set('/v1/driver/me', 'patch', {
    tags: ['Driver'],
    summary: 'Update my details',
    description:
      'Frozen while `pending_review` (422 UNDER_REVIEW): otherwise a driver could swap the licence number after the photos were approved, and the verification would attest a document nobody checked.',
    requestBody: body({
      type: 'object',
      properties: {
        fullName: { type: 'string', minLength: 1, maxLength: 160 },
        phone: { type: 'string', maxLength: 32 },
        licenceNumber: { type: 'string', maxLength: 64 },
        licenceExpiresOn: { type: 'string', format: 'date' },
      },
    }),
    responses: { ...ok(ref('Driver')), ...errors() },
  });
  set('/v1/driver/me/documents', 'post', {
    tags: ['Driver'],
    summary: 'Attach a licence photo or selfie',
    description:
      'Upload through `/v1/media/uploads` to the **`driver-documents`** bucket first and send the path. Bytes never pass through here, and a path outside your own namespace is **403** — submitting somebody else licence is the one thing this flow exists to prevent. **Latest wins per kind**, so retaking a photo replaces the old one and the reviewer only ever sees the current set.',
    requestBody: body(
      {
        type: 'object',
        required: ['kind', 'bucket', 'path'],
        properties: {
          kind: { type: 'string', enum: ['licence_front', 'licence_back', 'selfie', 'id_card'] },
          bucket: { type: 'string', enum: ['driver-documents'] },
          path: { type: 'string', maxLength: 300 },
        },
      },
      { kind: 'licence_front', bucket: 'driver-documents', path: 'ACCOUNT_ID/licence.jpg' },
    ),
    responses: { ...ok(ref('Driver')), ...errors() },
  });
  set('/v1/driver/me/submit', 'post', {
    tags: ['Driver'],
    summary: 'Submit for review',
    description:
      '**`licence_front` and `selfie` are both required.** Without the selfie, verified would mean only that somebody photographed a licence — not necessarily their own. A short set is **422 DOCUMENTS_INCOMPLETE** with the missing kinds named, so the app can send the user back to the right step.',
    responses: { ...ok(ref('Driver')), ...errors() },
  });
  set('/v1/driver/me/availability', 'patch', {
    tags: ['Driver'],
    summary: 'Go online or offline',
    description:
      'Only a **verified** driver may go online (403 otherwise). Going offline is always allowed — it must never be possible to get stuck online. Omitting lat/lng on a ping keeps the last known position rather than blanking it.',
    requestBody: body(
      {
        type: 'object',
        required: ['isOnline'],
        properties: {
          isOnline: { type: 'boolean' },
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lng: { type: 'number', minimum: -180, maximum: 180 },
        },
      },
      { isOnline: true, lat: 36.7538, lng: 3.0588 },
    ),
    responses: { ...ok(ref('Driver')), ...errors() },
  });
  set('/v1/driver/review', 'get', {
    tags: ['Driver'],
    summary: 'The review queue (ops)',
    description:
      'Oldest submission first, because the person waiting longest is the one most likely to give up. Requires `platform.admin`.',
    parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 200 } }],
    responses: { ...ok(listOf('Driver')), ...errors() },
  });
  set('/v1/driver/{id}/verification', 'patch', {
    tags: ['Driver'],
    summary: 'Decide a verification (ops)',
    description:
      'A `rejected` or `suspended` decision **requires a reason**: a refusal the driver cannot act on just becomes a support ticket. Verification grants the `driver` role (carrying `driver.work`) through a reactor, and a suspension revokes it — being allowed to drive is the outcome of a check, so it is never handed out at signup. A refusal also forces the driver offline in the same transaction, so there is no window where dispatch could still pick them up.',
    requestBody: body(
      {
        type: 'object',
        required: ['status'],
        properties: {
          status: { type: 'string', enum: ['verified', 'rejected', 'suspended'] },
          reason: { type: 'string', maxLength: 1000 },
        },
      },
      { status: 'rejected', reason: 'La photo du permis est illisible.' },
    ),
    responses: { ...ok(ref('Driver')), ...errors() },
  });

  // ── Social ────────────────────────────────────────────────────────────
  set('/v1/feed', 'get', {
    tags: ['Social'],
    summary: 'The community feed',
    description:
      'Published posts, newest first, keyset-paginated. **There is no follow graph** — this is every post, which is deliberate rather than unfinished: nothing in the app lets a user follow anyone, so a graph nobody could populate would only make the feed empty. Narrow it with `author` (a profile timeline) or `supplier` (a business page).',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100, default: 20 } },
      {
        name: 'cursor',
        in: 'query',
        schema: { type: 'string' },
        description: 'Pass back the `nextCursor` you were given. Null means last page.',
      },
      {
        name: 'author',
        in: 'query',
        schema: { type: 'string', format: 'uuid' },
        description: 'Only this account’s posts.',
      },
      {
        name: 'supplier',
        in: 'query',
        schema: { type: 'string', format: 'uuid' },
        description: 'Only posts made on behalf of this business.',
      },
    ],
    responses: { ...ok(ref('PostPage')), ...errors() },
  });
  set('/v1/posts', 'post', {
    tags: ['Social'],
    summary: 'Publish a post',
    description:
      'Needs text or at least one media item (422 otherwise). Media goes up through `POST /v1/media/uploads` to the **post-media** bucket first — send the returned paths here, in the order they should appear. Bytes never pass through this endpoint, and a path outside your own upload namespace is rejected. `asSupplierId` posts **as a business** and requires a supplier-scoped token for that exact supplier: the badge is what readers trust, so it is not a free-text field.',
    requestBody: body(
      {
        type: 'object',
        properties: {
          body: { type: 'string', maxLength: 5000 },
          media: {
            type: 'array',
            maxItems: 10,
            items: {
              type: 'object',
              required: ['kind', 'bucket', 'path'],
              properties: {
                kind: { type: 'string', enum: ['photo', 'video'] },
                bucket: { type: 'string', enum: ['post-media'] },
                path: { type: 'string', maxLength: 300 },
                durationMs: { type: 'integer', description: 'Video only.' },
              },
            },
          },
          asSupplierId: { type: 'string', format: 'uuid' },
        },
      },
      {
        body: 'Nouvelle arrivée : plaquettes de frein Bosch',
        media: [{ kind: 'photo', bucket: 'post-media', path: 'ACCOUNT_ID/1739357000_1.jpg' }],
      },
    ),
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}', 'get', {
    tags: ['Social'],
    summary: 'Post detail',
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}', 'delete', {
    tags: ['Social'],
    summary: 'Retract your own post',
    description:
      'Sets status `removed` rather than deleting: a post somebody has commented on or reported should stop being visible without taking the conversation, or the evidence, with it. **404** if the post is not yours — the endpoint does not confirm it exists.',
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}/takedown', 'post', {
    tags: ['Social'],
    summary: 'Administrative takedown',
    description: 'Any post, with a stated reason. Requires `platform.admin`.',
    requestBody: body(
      {
        type: 'object',
        required: ['reason'],
        properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } },
      },
      { reason: 'Spam' },
    ),
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}/like', 'post', {
    tags: ['Social'],
    summary: 'Like a post',
    description:
      'Idempotent — double-tapping is how people use a like button, so a second call leaves one like and one count. Returns the post with the updated `likeCount` and `likedByMe`.',
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}/like', 'delete', {
    tags: ['Social'],
    summary: 'Remove your like',
    description: 'Also idempotent: un-liking something you never liked changes nothing.',
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}/comments', 'get', {
    tags: ['Social'],
    summary: 'Comments, oldest first',
    description: 'A thread is read in the order it was said, so this pages forwards.',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100, default: 50 } },
      { name: 'cursor', in: 'query', schema: { type: 'string' } },
    ],
    responses: { ...ok(ref('CommentPage')), ...errors() },
  });
  set('/v1/posts/{id}/comments', 'post', {
    tags: ['Social'],
    summary: 'Comment on a post',
    requestBody: body(
      {
        type: 'object',
        required: ['body'],
        properties: {
          body: { type: 'string', minLength: 1, maxLength: 2000 },
          asSupplierId: {
            type: 'string',
            format: 'uuid',
            description: 'Comment as a business. Same scope requirement as posting.',
          },
        },
      },
      { body: 'Toujours disponible ?' },
    ),
    responses: {
      '201': { description: 'Created', content: { 'application/json': { schema: ref('Comment') } } },
      ...errors(),
    },
  });

  // ── Client · Garage ────────────────────────────────────────────────────
  const vehicleBody = {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: 120, example: 'Ma Clio' },
      brand: { type: 'string', maxLength: 80, example: 'Renault' },
      model: { type: 'string', maxLength: 80, example: 'Clio IV' },
      year: { type: 'integer', minimum: 1900, maximum: 2100, example: 2018 },
      vin: { type: 'string', maxLength: 32 },
      plate: { type: 'string', maxLength: 16, example: '00123-116-16' },
      mileageKm: { type: 'integer', minimum: 0, example: 84000 },
      photoUrl: { type: 'string', format: 'uri' },
      resolveTecDoc: {
        type: 'boolean',
        description: 'Try to match the vehicle against TecDoc on creation.',
      },
    },
  };
  set('/v1/vehicles', 'get', {
    tags: ['Client · Garage'],
    summary: 'The caller’s vehicles',
    responses: { ...ok(listOf('Vehicle')), ...errors() },
  });
  set('/v1/vehicles', 'post', {
    tags: ['Client · Garage'],
    summary: 'Add a vehicle',
    requestBody: body(vehicleBody, { brand: 'Renault', model: 'Clio IV', year: 2018, mileageKm: 84000 }),
    responses: { ...ok(ref('Vehicle')), ...errors() },
  });
  set('/v1/vehicles/{id}', 'get', {
    tags: ['Client · Garage'],
    summary: 'Vehicle detail',
    responses: { ...ok(ref('Vehicle')), ...errors() },
  });
  set('/v1/vehicles/{id}', 'patch', {
    tags: ['Client · Garage'],
    summary: 'Rename / re-plate / set health',
    requestBody: body({
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 120 },
        plate: { type: 'string', maxLength: 16 },
        photoUrl: { type: 'string', format: 'uri' },
        healthStatus: {
          type: 'string',
          enum: ['optimal', 'good', 'warning', 'critical', 'urgent'],
        },
      },
    }),
    responses: { ...ok(ref('Vehicle')), ...errors() },
  });
  set('/v1/vehicles/{id}', 'delete', {
    tags: ['Client · Garage'],
    summary: 'Remove a vehicle',
    responses: { '204': { description: 'Removed' }, ...errors() },
  });
  set('/v1/vehicles/{id}/mileage', 'patch', {
    tags: ['Client · Garage'],
    summary: 'Record the odometer',
    description:
      'Advancing mileage is what makes interval-based maintenance tasks fall due, and what clears the notification lock.\n\n' +
      'A reading may not go DOWN: a lower value is **422 `MILEAGE_LOWER`** and changes nothing at all — not the number, not `mileageUpdatedAt`, no history row — so a typo cannot buy another 30 days. An EQUAL value is accepted, because the app retries with the same figure when a confirmation was interrupted.\n\n' +
      'A correction downwards is `PATCH /v1/admin/vehicles/{id}/mileage`, under `support.mileage.override`.\n\n' +
      'Reachable while the account is locked — this is the endpoint that unlocks it.',
    requestBody: body(
      {
        type: 'object',
        required: ['mileageKm'],
        properties: { mileageKm: { type: 'integer', minimum: 0, example: 86500 } },
      },
      { mileageKm: 86500 },
    ),
    responses: { ...ok(ref('Vehicle')), ...errors() },
  });
  set('/v1/vehicles/{id}/mileage-history', 'get', {
    tags: ['Client · Garage'],
    summary: 'Every reading this car has had',
    description:
      'Newest first. The owner can see it because the owner is the one who cannot lower a value: to ask support for a correction they have to be able to point at the figure that is wrong and when it was entered.',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
    ],
    responses: { ...ok(listOf('MileageHistoryEntry')), ...errors() },
  });
  set('/v1/vehicles/{id}/health', 'get', {
    tags: ['Client · Garage'],
    summary: 'Health history',
    responses: { ...ok(listOf('HealthEntry')), ...errors() },
  });
  set('/v1/vehicles/{id}/maintenance', 'get', {
    tags: ['Client · Garage'],
    summary: 'Maintenance tasks',
    responses: { ...ok(listOf('MaintenanceTask')), ...errors() },
  });
  set('/v1/vehicles/{id}/maintenance', 'post', {
    tags: ['Client · Garage'],
    summary: 'Add a maintenance task',
    description:
      'Give an interval (km or months) for a recurring task, or a fixed due point. At least one is needed for the task to ever fall due.',
    requestBody: body(
      {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200, example: 'Vidange' },
          intervalKm: { type: 'integer', minimum: 1, example: 10000 },
          intervalMonths: { type: 'integer', minimum: 1, example: 12 },
          dueAtKm: { type: 'integer', minimum: 1 },
          dueDate: { type: 'string', format: 'date' },
        },
      },
      { title: 'Vidange', intervalKm: 10000 },
    ),
    responses: { ...ok(ref('MaintenanceTask')), ...errors() },
  });

  // ── Media ─────────────────────────────────────────────────────────────
  set('/v1/media/uploads', 'post', {
    tags: ['Media'],
    summary: 'Pre-signed upload URL',
    description:
      'Bytes never pass through this API. Ask for a URL, PUT the file straight to storage, then send the returned `path` on whatever resource uses it. The server namespaces every object under the caller’s account, so paths cannot collide or leak.',
    requestBody: body(
      {
        type: 'object',
        required: ['bucket', 'filename'],
        properties: {
          bucket: {
            type: 'string',
            enum: [
              'registrations',
              'vehicle-photos',
              'part-photos',
              'avatars',
              'message-attachments',
              'post-media',
              'driver-documents',
              'supplier-media',
            ],
          },
          filename: { type: 'string', minLength: 1, maxLength: 200, example: 'front.jpg' },
          contentType: { type: 'string', maxLength: 100, example: 'image/jpeg' },
        },
      },
      { bucket: 'vehicle-photos', filename: 'front.jpg', contentType: 'image/jpeg' },
    ),
    responses: { ...ok(ref('SignedUpload')), ...errors() },
  });
  set('/v1/media/downloads', 'post', {
    tags: ['Media'],
    summary: 'Signed URLs for stored objects',
    description:
      'Turns (bucket, path) references into URLs that load. Every bucket is private, so a stored pair renders nothing on its own. Batched: send everything on screen in one call, up to 50. The URLs need no headers — point an <img> at them — and expire after `expiresInSeconds` (default 3600). `post-media`, `avatars`, `supplier-media`, `vehicle-photos` and `part-photos` are readable by any signed-in caller because that content is already published to other people; `registrations`, `driver-documents` and `message-attachments` only within your own upload namespace. Documents are NOT served here — use /v1/documents/{id}/download, which checks the order behind them. A `url` of null means storage has no such object.',
    requestBody: body(
      {
        type: 'object',
        required: ['items'],
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: ref('MediaRef'),
          },
          expiresInSeconds: { type: 'integer', minimum: 60, maximum: 86400, default: 3600 },
        },
      },
      { items: [{ bucket: 'post-media', path: '8f1c.../1730300000_front.jpg' }] },
    ),
    responses: {
      ...ok({
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                bucket: { type: 'string' },
                path: { type: 'string' },
                url: { type: 'string', nullable: true },
                expiresAt: { type: 'string', format: 'date-time', nullable: true },
              },
            },
          },
        },
      }),
      ...errors(),
    },
  });
  set('/v1/vehicles/scan', 'post', {
    tags: ['Media'],
    summary: 'OCR a carte grise',
    description:
      'Upload the photo first via /v1/media/uploads to the `registrations` bucket, then pass its path here. Returns a DRAFT only — the client confirms the fields before any vehicle is created.',
    requestBody: body(
      {
        type: 'object',
        required: ['path'],
        properties: {
          bucket: { type: 'string', enum: ['registrations'], default: 'registrations' },
          path: {
            type: 'string',
            maxLength: 300,
            description: 'Must sit under the caller’s own upload namespace.',
          },
        },
      },
      { bucket: 'registrations', path: 'ACCOUNT_ID/1739357000_carte-grise.jpg' },
    ),
    responses: {
      '200': {
        description: 'OK',
        content: {
          'application/json': {
            schema: { type: 'object', properties: { draft: ref('RegistrationDraft') } },
          },
        },
      },
      ...errors(),
    },
  });

  // ── Client · Discovery ────────────────────────────────────────────────
  set('/v1/discovery/suppliers', 'get', {
    tags: ['Client · Discovery'],
    summary: 'Nearby suppliers',
    description: 'Demands a location. For browsing without one, use /v1/discovery/directory.',
    security: [],
    parameters: [
      { name: 'lat', in: 'query', required: true, schema: { type: 'number' }, example: 36.7538 },
      { name: 'lng', in: 'query', required: true, schema: { type: 'number' }, example: 3.0588 },
      { name: 'radiusM', in: 'query', schema: { type: 'integer', default: 15000 } },
      { name: 'vertical', in: 'query', schema: { type: 'string' }, example: 'parts' },
      { name: 'category', in: 'query', schema: { type: 'string' } },
      { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } },
    ],
    responses: { ...ok(listOf('NearbySupplier')), ...errors() },
  });
  set('/v1/discovery/directory', 'get', {
    tags: ['Client · Discovery'],
    summary: 'Services Directory',
    description:
      'Every field is optional, INCLUDING location — that is what separates it from nearby search, which demands a lat/lng the user may never have granted. Fuzzy name search via `q`; keyset pagination via `cursor`.',
    security: [],
    parameters: [
      { name: 'q', in: 'query', schema: { type: 'string', maxLength: 120 }, example: 'garage' },
      { name: 'vertical', in: 'query', schema: { type: 'string' }, example: 'garage' },
      { name: 'category', in: 'query', schema: { type: 'string' } },
      { name: 'city', in: 'query', schema: { type: 'string' }, example: 'Alger' },
      {
        name: 'lat',
        in: 'query',
        schema: { type: 'number' },
        description: 'With lng, adds distanceM and orders by proximity.',
      },
      { name: 'lng', in: 'query', schema: { type: 'number' } },
      { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } },
      { name: 'cursor', in: 'query', schema: { type: 'string' } },
    ],
    responses: { ...ok(ref('DirectoryPage')), ...errors() },
  });
  set('/v1/discovery/suppliers/{id}', 'get', {
    tags: ['Client · Discovery'],
    summary: 'Public supplier profile',
    security: [],
    responses: { ...ok(ref('DirectorySupplier')), ...errors() },
  });
  set('/v1/catalogue/service-types', 'get', {
    tags: ['Catalogue'],
    summary: 'Service types',
    security: [],
    parameters: [
      { name: 'vertical', in: 'query', schema: { type: 'string' }, example: 'garage' },
    ],
    responses: { ...ok(listOf('ServiceType')), ...errors() },
  });

  // ── Client · Marketplace ──────────────────────────────────────────────
  set('/v1/marketplace/listings', 'get', {
    tags: ['Client · Marketplace'],
    summary: 'Browse listings',
    parameters: [
      { name: 'brand', in: 'query', schema: { type: 'string' } },
      { name: 'model', in: 'query', schema: { type: 'string' } },
      { name: 'maxAmountMinor', in: 'query', schema: { type: 'integer' } },
      {
        name: 'fuelType',
        in: 'query',
        schema: { type: 'string', enum: ['essence', 'diesel', 'gpl', 'hybrid', 'electric'] },
      },
      { name: 'transmission', in: 'query', schema: { type: 'string', enum: ['manual', 'automatic'] } },
      { name: 'bodyType', in: 'query', schema: { type: 'string' } },
      { name: 'condition', in: 'query', schema: { type: 'string', enum: ['new', 'used', 'damaged'] } },
      { name: 'city', in: 'query', schema: { type: 'string' } },
      { name: 'minYear', in: 'query', schema: { type: 'integer' } },
      { name: 'maxMileageKm', in: 'query', schema: { type: 'integer' } },
      {
        name: 'acceptsOffers',
        in: 'query',
        schema: { type: 'string', enum: ['true', 'false'] },
        description:
          'Only listings taking offers. Send the literal `true` or `false` — `false` used to be read as true and returned exactly what you asked to exclude.',
      },
      {
        name: 'verifiedOnly',
        in: 'query',
        schema: { type: 'string', enum: ['true', 'false'] },
        description:
          'Only listings from a VERIFIED business. Private sellers are never verified — there is nothing to verify — so this narrows to showroom listings by construction.',
      },
      {
        name: 'minSellerRating',
        in: 'query',
        schema: { type: 'number', minimum: 1, maximum: 5 },
        description:
          'Only listings from a business rated at least this. A business with no reviews yet is EXCLUDED rather than counted as 0 or 5: "no rating" is not a low rating, but a buyer asking for 4+ is asking for proof.',
      },
      { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 200 } },
    ],
    responses: { ...ok(listOf('Listing')), ...errors() },
  });
  set('/v1/marketplace/listings', 'post', {
    tags: ['Client · Marketplace'],
    summary: 'Publish a listing',
    description: 'Photos go up through /v1/media/uploads first; send the resulting URLs here.',
    requestBody: body(
      {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 200 },
          brand: { type: 'string', maxLength: 80 },
          model: { type: 'string', maxLength: 80 },
          year: { type: 'integer', minimum: 1900, maximum: 2100 },
          mileageKm: { type: 'integer', minimum: 0 },
          amount: ref('Money'),
          description: { type: 'string', maxLength: 5000 },
          photoUrls: {
            type: 'array',
            maxItems: 20,
            items: { type: 'string', format: 'uri' },
            deprecated: true,
            description:
              'Legacy. The buckets are private, so there is no URL to put here — send `photos` instead. Still accepted for a client already in the field.',
          },
          photos: {
            type: 'array',
            maxItems: 20,
            items: ref('MediaRef'),
            description:
              'The photos, as returned by POST /v1/media/uploads into the `vehicle-photos` bucket. Must be your own uploads. Gallery order is array order.',
          },
          city: { type: 'string', maxLength: 120 },
          country: { type: 'string', minLength: 2, maxLength: 2, example: 'DZ' },
          lat: { type: 'number' },
          lng: { type: 'number' },
          fuelType: { type: 'string', enum: ['essence', 'diesel', 'gpl', 'hybrid', 'electric'] },
          transmission: { type: 'string', enum: ['manual', 'automatic'] },
          bodyType: {
            type: 'string',
            enum: [
              'citadine',
              'berline',
              'break',
              'suv',
              'monospace',
              'utilitaire',
              'coupe',
              'cabriolet',
              'pickup',
            ],
          },
          colour: { type: 'string', maxLength: 40 },
          doors: { type: 'integer', minimum: 1, maximum: 9 },
          engineHp: { type: 'integer', minimum: 1, maximum: 2000 },
          condition: { type: 'string', enum: ['new', 'used', 'damaged'] },
          isCustomsCleared: { type: 'boolean', description: 'Dedouanee. Omit if unknown.' },
          papersInOrder: { type: 'boolean' },
          ownerCount: { type: 'integer', minimum: 0 },
          accidentFree: { type: 'boolean' },
          offerRange: {
            type: 'object',
            required: ['minMinor'],
            description:
              'Opens bidding, and stays private to you. currency defaults to the asking price. See PUT /offer-range.',
            properties: {
              minMinor: { type: 'integer', minimum: 0 },
              maxMinor: { type: 'integer', minimum: 0 },
              currency: { type: 'string', example: 'DZD' },
            },
          },
        },
      },
      {
        title: 'Renault Clio IV 2018',
        brand: 'Renault',
        year: 2018,
        mileageKm: 84000,
        amount: { amountMinor: 185000000, currency: 'DZD' },
        city: 'Alger',
        country: 'DZ',
        fuelType: 'diesel',
        transmission: 'manual',
        bodyType: 'citadine',
        isCustomsCleared: true,
        papersInOrder: true,
        offerRange: { minMinor: 170000000, maxMinor: 185000000 },
      },
    ),
    responses: { ...ok(ref('Listing')), ...errors() },
  });
  set('/v1/marketplace/listings/{id}', 'get', {
    tags: ['Client · Marketplace'],
    summary: 'Listing detail',
    responses: { ...ok(ref('Listing')), ...errors() },
  });
  set('/v1/marketplace/listings/{id}/contact', 'post', {
    tags: ['Client · Marketplace'],
    summary: 'Contact the seller',
    description: 'Opens (or reuses) a conversation about this listing — see /v1/conversations.',
    requestBody: body(
      { type: 'object', properties: { message: { type: 'string', maxLength: 1000 } } },
      { message: 'Bonjour, la voiture est toujours disponible ?' },
    ),
    responses: { ...ok(ref('Conversation')), ...errors() },
  });

  // ── Marketplace · offers ──────────────────────────────────────────────
  set('/v1/marketplace/listings/{id}/private', 'get', {
    tags: ['Client · Marketplace'],
    summary: 'My own listing, with the private parts',
    description:
      'The owner view. Adds `offerRange` and `pendingBidCount`, neither of which appears on the public `GET /v1/marketplace/listings/{id}`. **404 if the listing is not yours** — not 403, so a stranger cannot confirm one exists.',
    responses: { ...ok(ref('Listing')), ...errors() },
  });
  set('/v1/marketplace/listings/{id}/offer-range', 'put', {
    tags: ['Client · Marketplace'],
    summary: 'Set the acceptance range (opens bidding)',
    description:
      '**Setting a range is what opens bidding** — a listing without one refuses offers with 422 `OFFERS_NOT_ACCEPTED`. The range is **private to the seller** and never appears on a public read: a buyer who learns the floor bids exactly the floor, and every offer above it is lost. A bid at or above `minMinor` notifies the seller; anything below is recorded and stays silent, which is the whole point. `maxMinor` is optional and does **not** cap what you hear about — a bid above the top is better news than the range asked for, so it notifies too. `currency` may be omitted when the listing has an asking price, and is then taken from it. PUT rather than POST because this is one value you replace, so a retried request leaves the same range.',
    requestBody: body(
      {
        type: 'object',
        required: ['minMinor'],
        properties: {
          minMinor: {
            type: 'integer',
            minimum: 0,
            description: 'The least you would seriously consider, in minor units.',
          },
          maxMinor: {
            type: 'integer',
            minimum: 0,
            description: 'The top of what you hoped for. Optional; must not be below minMinor.',
          },
          currency: { type: 'string', example: 'DZD' },
        },
      },
      { minMinor: 180000000, maxMinor: 200000000, currency: 'DZD' },
    ),
    responses: { ...ok(ref('Listing')), ...errors() },
  });
  set('/v1/marketplace/listings/{id}/offer-range', 'delete', {
    tags: ['Client · Marketplace'],
    summary: 'Close bidding',
    description:
      'Removes the range. Offers already placed keep the standing they were given when they were made — a bid that was in range when it arrived does not retroactively stop having been, and the seller was already told about it.',
    responses: { ...ok(ref('Listing')), ...errors() },
  });
  set('/v1/marketplace/listings/{id}/bids', 'post', {
    tags: ['Client · Marketplace'],
    summary: 'Make an offer',
    description:
      'Needs `listing.bid`. The currency must match the range (422 `CURRENCY_MISMATCH`), the listing must be taking offers (422 `OFFERS_NOT_ACCEPTED`), and you cannot bid on your own listing (422 `CANNOT_BID_ON_OWN_LISTING`). **Raising an offer is a new POST** — it supersedes your previous one, so the seller only ever sees one current number from you, and there is no update endpoint. The response deliberately **does not say whether your offer reached the range**: revealing that would let anyone find the floor by bisection — bid, read the standing, halve the interval, repeat.',
    requestBody: body(
      {
        type: 'object',
        required: ['amount'],
        properties: {
          amount: ref('Money'),
          message: { type: 'string', maxLength: 1000 },
        },
      },
      {
        amount: { amountMinor: 190000000, currency: 'DZD' },
        message: 'Je peux passer ce week-end.',
      },
    ),
    responses: {
      '201': { description: 'Placed', content: { 'application/json': { schema: ref('Bid') } } },
      ...errors(),
    },
  });
  set('/v1/marketplace/listings/{id}/bids', 'get', {
    tags: ['Client · Marketplace'],
    summary: 'Offers on a listing',
    description:
      'The **seller** sees every offer, highest first, each with its `standing`. Anyone else sees only their own offers, without `standing`.',
    responses: { ...ok(listOf('Bid')), ...errors() },
  });
  set('/v1/marketplace/bids', 'get', {
    tags: ['Client · Marketplace'],
    summary: 'Every offer I have made',
    parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 200 } }],
    responses: { ...ok(listOf('Bid')), ...errors() },
  });
  set('/v1/marketplace/bids/{id}', 'delete', {
    tags: ['Client · Marketplace'],
    summary: 'Withdraw my offer',
    description: '404 once the seller has decided it — there is nothing left to take back.',
    responses: { ...ok(ref('Bid')), ...errors() },
  });
  set('/v1/marketplace/bids/{id}/accept', 'post', {
    tags: ['Client · Marketplace'],
    summary: 'Accept an offer (seller)',
    description:
      '**Declines every other live offer on the listing in the same transaction** — one car, one buyer — and notifies each of those buyers that the car went elsewhere. 409 `BID_ALREADY_DECIDED` if it is not pending. **The listing status does not change:** a car sale here concludes with paperwork days later, so marking it sold the moment a price is agreed would be a claim the seller then has to undo. Accepting agrees a price; mark the listing sold yourself when it is done.',
    responses: { ...ok(ref('Bid')), ...errors() },
  });
  set('/v1/marketplace/bids/{id}/decline', 'post', {
    tags: ['Client · Marketplace'],
    summary: 'Decline an offer (seller)',
    description:
      'A reason is optional — declining an offer on a used car is an ordinary negotiation move, and "no thanks" is a complete answer. The buyer is notified either way, because silence after bidding is what buyers complain about everywhere.',
    requestBody: body(
      { type: 'object', properties: { reason: { type: 'string', maxLength: 1000 } } },
      { reason: 'Trop bas pour le moment' },
    ),
    responses: { ...ok(ref('Bid')), ...errors() },
  });

  // ── Messaging ─────────────────────────────────────────────────────────
  set('/v1/conversations', 'get', {
    tags: ['Messaging'],
    summary: 'Conversations, most recent first',
    parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
    responses: { ...ok(listOf('Conversation')), ...errors() },
  });
  set('/v1/conversations', 'post', {
    tags: ['Messaging'],
    summary: 'Start a conversation',
    description:
      'Idempotent per (participants, context): asking twice about the same listing returns the conversation that already exists rather than a second one. Pass `asSupplierId` to take part as a business.',
    requestBody: body(
      {
        type: 'object',
        required: ['withAccountId'],
        properties: {
          withAccountId: { type: 'string', format: 'uuid' },
          contextType: { type: 'string', enum: ['listing', 'request', 'order'] },
          contextId: { type: 'string', format: 'uuid' },
          subject: { type: 'string', maxLength: 200 },
          asSupplierId: {
            type: 'string',
            format: 'uuid',
            description: 'Requires the caller to hold that supplier’s scope.',
          },
        },
      },
      { withAccountId: '…', contextType: 'listing', contextId: '…' },
    ),
    responses: { ...ok(ref('Conversation')), ...errors() },
  });
  set('/v1/conversations/{id}', 'get', {
    tags: ['Messaging'],
    summary: 'Conversation detail',
    responses: { ...ok(ref('Conversation')), ...errors() },
  });
  set('/v1/conversations/{id}/messages', 'get', {
    tags: ['Messaging'],
    summary: 'Messages, newest first',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } },
      { name: 'cursor', in: 'query', schema: { type: 'string' } },
    ],
    responses: { ...ok(ref('MessagePage')), ...errors() },
  });
  set('/v1/conversations/{id}/messages', 'post', {
    tags: ['Messaging'],
    summary: 'Send a message',
    description:
      'A text message needs `body`. A photo or voice note needs `attachmentBucket` + `attachmentPath` from /v1/media/uploads — upload first, then send the path. Voice notes should carry `durationMs` so the client can draw the waveform without fetching the audio.',
    requestBody: body(
      {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['text', 'photo', 'voice'], default: 'text' },
          body: { type: 'string', maxLength: 4000 },
          attachmentBucket: { type: 'string', example: 'message-attachments' },
          attachmentPath: { type: 'string', maxLength: 300 },
          durationMs: { type: 'integer', maximum: 600000 },
        },
      },
      { kind: 'text', body: 'Bonjour, je passe demain matin.' },
    ),
    responses: { ...ok(ref('Message')), ...errors() },
  });
  set('/v1/conversations/{id}/read', 'post', {
    tags: ['Messaging'],
    summary: 'Mark as read',
    description: 'Moves the caller’s read marker to now, which is what clears `unreadCount`.',
    responses: { '204': { description: 'Marked' }, ...errors() },
  });

  // ── Documents ─────────────────────────────────────────────────────────
  set('/v1/documents', 'get', {
    tags: ['Documents'],
    summary: 'Documents issued TO the caller — where a client finds its factures',
    description:
      '**This is the facture list for a client.** `GET /v1/documents?type=invoice` returns every facture issued to the caller, newest first; `GET /v1/documents/{id}/download` then gives a short-lived URL for the PDF.\n\n' +
      'It answers by RECIPIENT. A business is not the recipient of its own facture, so a supplier wanting the ones it ISSUED wants `GET /v1/supplier/documents`.\n\n' +
      '**Factures are issued automatically, never on demand.** There is deliberately no endpoint that CREATES a document from a request body and there will not be one: a signature over client-supplied content would certify nothing — a supplier could mint a facture for any amount against any NIF and our own key would vouch for it. The server issues them from events it already trusts, within seconds of the charge being recorded. Your job is to list, download and verify.',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      {
        name: 'type',
        in: 'query',
        description: 'Narrow to one kind. `invoice` is the factures.',
        schema: {
          type: 'string',
          enum: [
            'reservation_confirmation',
            'quotation',
            'purchase_order',
            'invoice',
            'credit_note',
            'receipt',
          ],
        },
      },
    ],
    responses: { ...ok(listOf('Document')), ...errors() },
  });
  set('/v1/supplier/documents', 'get', {
    tags: ['Supplier · Business', 'Documents'],
    summary: 'Documents this business has ISSUED — its own ledger',
    description:
      'Requires a supplier-scoped token. `?type=invoice` is the sales ledger: every facture this business has issued, newest first.\n\n' +
      'It exists because `GET /v1/documents` answers by recipient, which left a facture visible to the client and invisible to the business whose NIF, NIS, RC and article d’imposition are printed on it. A facture is not a courtesy copy for the issuer — it is the document that commits them, and the set of them is what an accountant asks for.\n\n' +
      'Scoped to the token’s own supplier, so there is no id to tamper with. `GET /v1/documents/{id}/download` works for the issuer too.',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      {
        name: 'type',
        in: 'query',
        description: 'Narrow to one kind. `invoice` is the factures.',
        schema: {
          type: 'string',
          enum: [
            'reservation_confirmation',
            'quotation',
            'purchase_order',
            'invoice',
            'credit_note',
            'receipt',
          ],
        },
      },
    ],
    responses: { ...ok(listOf('Document')), ...errors() },
  });
  set('/v1/documents/{id}/download', 'get', {
    tags: ['Documents'],
    summary: 'Short-lived download URL',
    description:
      'The bucket is private — there is no permanent public link to a document. Fetch the URL when the user taps; do not cache it.\n\n' +
      'Either party to the document may download it: the client it was issued to, or — with a supplier-scoped token — the business that issued it. Anyone else gets **404**, not 403, because a document id should not be confirmable by someone with no claim to it.',
    responses: {
      '200': {
        description: 'OK',
        content: {
          'application/json': {
            schema: { type: 'object', properties: { url: { type: 'string' } } },
          },
        },
      },
      ...errors(),
    },
  });
  set('/v1/documents/keys', 'get', {
    tags: ['Documents'],
    summary: 'Public signing keys',
    description:
      'So a third party can verify a document offline. Without this, "authentic" only means "our API said so", which proves nothing to someone who does not trust us.',
    security: [],
    responses: { ...ok(ref('PublicKeys')), ...errors() },
  });
  set('/v1/documents/verify/{fingerprint}', 'get', {
    tags: ['Documents'],
    summary: 'Verify by the fingerprint on the document',
    description:
      "Open to the world — this is what the QR on every document opens. `fingerprint` is the document's `contentHash`: the 64-character SHA-256 printed on the page. Separators and case are ignored, so the value can be typed straight out of the groups it is printed in. A document NUMBER is accepted on the same path, for documents issued before fingerprints existed and for anyone who only has the reference. Returns status and authenticity only — no amounts and no parties — because numbers are guessable.",
    security: [],
    responses: { ...ok(ref('VerificationResult')), ...errors() },
  });
  set('/v1/documents/verify/{fingerprint}', 'post', {
    tags: ['Documents'],
    summary: 'Verify a file you hold',
    description:
      'The stronger check: send the bytes YOU have and we compare them against what we sealed. Proves your copy is the real one instead of asking you to trust our screen. `fingerprint` is the printed content hash, or the document number.',
    security: [],
    requestBody: body({
      type: 'object',
      properties: {
        file: { type: 'string', format: 'byte', description: 'Base64 of the PDF you hold.' },
      },
    }),
    responses: { ...ok(ref('VerificationResult')), ...errors() },
  });
  set('/v1/documents/{id}/void', 'post', {
    tags: ['Documents'],
    summary: 'Annul a document (admin)',
    description:
      'NOT a delete. The stored bytes stay exactly as issued, so a voided document stays provably authentic while ceasing to be valid, and the verifier says so. Purely administrative — no accounting entry is produced.',
    requestBody: body(
      {
        type: 'object',
        required: ['reason'],
        properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } },
      },
      { reason: 'Issued against the wrong order' },
    ),
    responses: { ...ok(ref('Document')), ...errors() },
  });

  // ── Client · Fulfilment ───────────────────────────────────────────────
  set('/v1/reservations', 'get', {
    tags: ['Client · Fulfilment'],
    summary: 'The caller’s reservations',
    parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
    responses: { ...ok(listOf('Reservation')), ...errors() },
  });
  set('/v1/reservations/{id}/quote', 'post', {
    tags: ['Client · Fulfilment'],
    summary: 'Answer the devis',
    description:
      'The workshop has quoted; this is the customer agreeing or refusing.\n\n' +
      '`accept` confirms the booking **at the quoted price** and moves it to `accepted`. `decline` ends it as `declined` \u2014 deliberately distinct from cancelling, which is walking away before any price existed.\n\n' +
      'A devis that has lapsed is **409 `QUOTE_EXPIRED`**, checked against the DATABASE clock rather than the sweep: the sweep runs every minute, so a just-lapsed offer can still read `quoted`, and accepting it would hold the workshop to a price it had already withdrawn.',
    parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
    requestBody: body(
      {
        type: 'object',
        required: ['answer'],
        properties: { answer: { type: 'string', enum: ['accept', 'decline'] } },
      },
      { answer: 'accept' },
    ),
    responses: { ...ok(ref('Reservation')), ...errors() },
  });
  set('/v1/reservations', 'post', {
    tags: ['Client · Fulfilment'],
    summary: 'Book a slot, or a half-day',
    description:
      '**Two ways to say WHEN, and exactly one of them per request.**\n\n' +
      '`date` + `halfDay` is what a garage actually takes \u2014 nobody wants a 10:20 appointment for a brake job. It is resolved against that supplier\u2019s own published opening hours at the moment of booking (falling back to 08:00\u201312:00 / 13:00\u201317:00 when they have published none), and what gets stored is always an exact range.\n\n' +
      '`slotStart` + `slotEnd` is the precise form, for a bay with one lift.\n\n' +
      'Sending both, or half of either, is a **400**.\n\n' +
      '`isRush` asks for it urgently. It is a REQUEST, not a price: the workshop decides what the hurry is worth and puts it in the devis. What comes back next depends on the service \u2014 a fixed-price one is accepted directly, a quoted one is answered with a devis you then accept or refuse at `POST /v1/reservations/{id}/quote`.',
    requestBody: body(
      {
        type: 'object',
        required: ['supplierId', 'serviceTypeKey'],
        properties: {
          supplierId: { type: 'string', format: 'uuid' },
          branchId: { type: 'string', format: 'uuid' },
          serviceTypeKey: { type: 'string', maxLength: 64, example: 'oil_change' },
          vehicleId: { type: 'string', format: 'uuid' },
          slotStart: { type: 'string', format: 'date-time' },
          slotEnd: { type: 'string', format: 'date-time' },
          date: { type: 'string', format: 'date', example: '2026-12-09' },
          halfDay: { type: 'string', enum: ['morning', 'afternoon'] },
          note: { type: 'string', maxLength: 500 },
          isRush: { type: 'boolean' },
        },
      },
      {
        supplierId: '…',
        serviceTypeKey: 'brake_service',
        date: '2026-12-09',
        halfDay: 'morning',
      },
    ),
    responses: { ...ok(ref('Reservation')), ...errors() },
  });
  set('/v1/reservations/{id}', 'delete', {
    tags: ['Client · Fulfilment'],
    summary: 'Cancel a reservation',
    responses: { ...ok(ref('Reservation')), ...errors() },
  });
  set('/v1/assistance', 'get', {
    tags: ['Client · Fulfilment'],
    summary: 'The caller’s assistance requests',
    parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
    responses: { ...ok(listOf('AssistanceRequest')), ...errors() },
  });
  set('/v1/assistance', 'post', {
    tags: ['Client · Fulfilment'],
    summary: 'Call for roadside assistance',
    requestBody: body(
      {
        type: 'object',
        required: ['serviceType', 'lat', 'lng'],
        properties: {
          serviceType: {
            type: 'string',
            enum: ['breakdown', 'tow', 'battery', 'tyre', 'fuel', 'lockout'],
          },
          lat: { type: 'number', minimum: -90, maximum: 90 },
          lng: { type: 'number', minimum: -180, maximum: 180 },
          vehicleId: { type: 'string', format: 'uuid' },
          description: { type: 'string', maxLength: 1000 },
          pickupAddress: { type: 'string', maxLength: 300 },
        },
      },
      { serviceType: 'tow', lat: 36.7538, lng: 3.0588, description: 'Ne démarre plus' },
    ),
    responses: { ...ok(ref('AssistanceRequest')), ...errors() },
  });
  set('/v1/assistance/{id}', 'delete', {
    tags: ['Client · Fulfilment'],
    summary: 'Cancel an assistance request',
    responses: { ...ok(ref('AssistanceRequest')), ...errors() },
  });

  // ── Supplier · Business ───────────────────────────────────────────────
  set('/v1/supplier/fiscal', 'patch', {
    tags: ['Supplier · Business'],
    summary: 'Fiscal identity',
    description:
      'REQUIRED BEFORE ANY INVOICE CAN BE ISSUED. Algerian law makes NIF, NIS, RC and the article d’imposition mandatory mentions on a facture, so until all four are present the invoice reactor refuses to issue rather than produce a document that only looks official. Fields are merged — send one at a time if you like.',
    requestBody: body(
      {
        type: 'object',
        properties: {
          legalName: { type: 'string', maxLength: 200, example: 'SARL PIECES AUTO ALGER' },
          address: { type: 'string', maxLength: 300 },
          nif: { type: 'string', maxLength: 40, example: '000216001234567' },
          nis: { type: 'string', maxLength: 40 },
          rc: { type: 'string', maxLength: 40, example: '16/00-1234567B16' },
          taxArticle: { type: 'string', maxLength: 40 },
        },
      },
      {
        legalName: 'SARL PIECES AUTO ALGER',
        nif: '000216001234567',
        nis: '000216001234567',
        rc: '16/00-1234567B16',
        taxArticle: '16000123456',
      },
    ),
    responses: { ...ok(ref('Supplier')), ...errors() },
  });
  set('/v1/supplier/products', 'get', {
    tags: ['Supplier · Business'],
    summary: 'Products',
    responses: { ...ok(listOf('Product')), ...errors() },
  });
  set('/v1/supplier/products', 'post', {
    tags: ['Supplier · Business'],
    summary: 'Add a product',
    requestBody: body(
      {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 200 },
          tecdocArticleId: { type: 'integer' },
          reference: { type: 'string', maxLength: 120 },
          categoryKey: { type: 'string', maxLength: 64 },
          amount: ref('Money'),
          quantity: { type: 'integer', minimum: 0 },
          isDeal: { type: 'boolean', description: 'Surfaces it under /v1/supplier/deals.' },
        },
      },
      {
        name: 'Plaquettes de frein avant',
        reference: 'BP-1234',
        amount: { amountMinor: 450000, currency: 'DZD' },
        quantity: 12,
      },
    ),
    responses: { ...ok(ref('Product')), ...errors() },
  });
  set('/v1/supplier/products/{id}', 'patch', {
    tags: ['Supplier · Business'],
    summary: 'Update a product',
    requestBody: body({
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 200 },
        reference: { type: 'string', maxLength: 120 },
        categoryKey: { type: 'string', maxLength: 64 },
        amount: ref('Money'),
        quantity: { type: 'integer', minimum: 0 },
        isDeal: { type: 'boolean' },
      },
    }),
    responses: { ...ok(ref('Product')), ...errors() },
  });
  set('/v1/supplier/products/{id}', 'delete', {
    tags: ['Supplier · Business'],
    summary: 'Delete a product',
    responses: { '204': { description: 'Deleted' }, ...errors() },
  });
  set('/v1/supplier/deals', 'get', {
    tags: ['Supplier · Business'],
    summary: 'Products flagged as deals',
    responses: { ...ok(listOf('Product')), ...errors() },
  });
  set('/v1/supplier/offers', 'get', {
    tags: ['Supplier · Business'],
    summary: 'Service offers',
    responses: { ...ok(listOf('ServiceOffer')), ...errors() },
  });
  set('/v1/supplier/offers', 'post', {
    tags: ['Supplier · Business'],
    summary: 'Add a service offer',
    requestBody: body(
      {
        type: 'object',
        required: ['serviceTypeKey', 'name'],
        properties: {
          serviceTypeKey: { type: 'string', maxLength: 64, example: 'oil_change' },
          name: { type: 'string', minLength: 1, maxLength: 200 },
          description: { type: 'string', maxLength: 2000 },
          amount: ref('Money'),
          durationMins: { type: 'integer', minimum: 1 },
        },
      },
      {
        serviceTypeKey: 'oil_change',
        name: 'Vidange + filtre',
        amount: { amountMinor: 350000, currency: 'DZD' },
        durationMins: 45,
      },
    ),
    responses: { ...ok(ref('ServiceOffer')), ...errors() },
  });
  set('/v1/supplier/offers/{id}', 'delete', {
    tags: ['Supplier · Business'],
    summary: 'Delete a service offer',
    responses: { '204': { description: 'Deleted' }, ...errors() },
  });

  // ── Supplier · Calendar & dispatch ────────────────────────────────────
  set('/v1/supplier/reservations', 'get', {
    tags: ['Supplier · Calendar'],
    summary: 'The supplier’s calendar',
    description:
      'Each booking carries its customer and its car, resolved across module boundaries. Do not build a label out of clientAccountId when customer.name is null.',
    parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
    responses: { ...ok(listOf('SupplierReservation')), ...errors() },
  });
  set('/v1/supplier/reservations/{id}', 'get', {
    tags: ['Supplier · Calendar'],
    summary: 'One booking, by id — where a scanned confirmation lands',
    description:
      'Scanning a confirmation returns `subject: { type: "reservation", id }`; this is the route that id is for. A booking made with another supplier is 404, never 403.',
    parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
    responses: { ...ok(ref('SupplierReservation')), ...errors() },
  });
  set('/v1/supplier/reservations/{id}', 'patch', {
    tags: ['Supplier · Calendar'],
    summary: 'Quote / accept / reject / reschedule / complete / charge',
    description:
      '**THE DEVIS.** A service whose `pricing_model` is `quote` cannot be accepted bare — `accept` on one is **422 `QUOTE_REQUIRED`**. Answer with `action: "quote"` instead, carrying `amountMinor`, `currency` and `validForHours`; the booking moves to `quoted`, holds its slot, and waits for the customer. A **signed devis** (DEV- series) is issued within seconds and appears in the client\u2019s `GET /v1/documents`.\n\n' +
      'A fixed-price service (`oil_change`) is accepted directly and never needs a devis.\n\n' +
      '`amountMinor` is TTC. `rushSurchargeMinor` is the part of it you are charging for urgency \u2014 **included in** the total, not added to it, and refused if larger than it (`RUSH_EXCEEDS_TOTAL`). The customer asked for urgency with `isRush` at booking; what it costs is yours to decide, not the platform\u2019s.\n\n' +
      '`validForHours` is 1\u2013720. A devis that never expires is a price you are held to for ever; a lapsed one sweeps to `expired` every minute and frees the slot.\n\n' +
      'ONE DEVIS PER BOOKING. A revised price means rejecting and re-booking \u2014 that keeps the numbered series gapless and the document idempotent against a redelivered event.\n\n' +
      'A reschedule must carry both slotStart and slotEnd.\n\n' +
      '**Charging, and the facture.** Pass `amountMinor` + `currency` with `complete` to price the job in the same call, or send `action: "charge"` afterwards — the supplier app’s existing Terminer button never asked for money, so both routes exist and both end in the same facture. A charge above zero issues a sealed, numbered **facture** to the client within seconds (see `GET /v1/documents`).\n\n' +
      '`amountMinor: 0` is allowed and records a job done for nothing; it issues no facture, because a document for 0,00 is not one anybody needs.\n\n' +
      '**Write-once.** Repeating the same amount is accepted and changes nothing, so a retry is safe. A DIFFERENT amount is **409 `ALREADY_CHARGED`**: the facture has already been sealed and handed to the customer, and correcting it is a credit note, not an UPDATE. Charging a booking that is not completed is **409 `RESERVATION_NOT_COMPLETED`**.',
    requestBody: body(
      {
        type: 'object',
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['accept', 'quote', 'reject', 'reschedule', 'complete', 'charge'],
          },
          reason: { type: 'string', maxLength: 500 },
          slotStart: { type: 'string', format: 'date-time' },
          slotEnd: { type: 'string', format: 'date-time' },
          amountMinor: {
            type: 'integer',
            minimum: 0,
            example: 450000,
            description:
              'Integer minor units, TTC. Required with `charge` and with `quote`, optional with `complete`.',
          },
          currency: { type: 'string', minLength: 3, maxLength: 3, example: 'DZD' },
          quoteNote: {
            type: 'string',
            maxLength: 2000,
            description: 'What you will do for the money. Printed on the devis.',
          },
          validForHours: {
            type: 'integer',
            minimum: 1,
            maximum: 720,
            example: 48,
            description: 'How long the offer stands. Required with `quote`.',
          },
          rushSurchargeMinor: {
            type: 'integer',
            minimum: 0,
            description: 'The part of the total that is the rush surcharge. Included in it.',
          },
        },
      },
      { action: 'quote', amountMinor: 450000, currency: 'DZD', validForHours: 48 },
    ),
    responses: { ...ok(ref('Reservation')), ...errors() },
  });
  set('/v1/supplier/assistance/{id}', 'patch', {
    tags: ['Supplier · Calendar'],
    summary: 'Claim, advance and charge a roadside job',
    description:
      'Requires a supplier-scoped token.\n\n' +
      '**Charging, and the facture.** Same two routes as a booking: `amountMinor` + `currency` with `complete`, or `action: "charge"` afterwards — the price of a tow depends on the distance actually driven, so it often lands after the job is closed. A charge above zero issues a sealed, numbered **facture**; `0` records a courtesy call-out and issues none.\n\n' +
      'Write-once: the same amount again is accepted, a different one is **409 `ALREADY_CHARGED`**. Charging an unfinished job is **409 `ASSISTANCE_NOT_COMPLETED`**.',
    requestBody: body(
      {
        type: 'object',
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['accept', 'en_route', 'complete', 'charge'] },
          amountMinor: {
            type: 'integer',
            minimum: 0,
            example: 800000,
            description: 'Integer minor units. Required with `charge`, optional with `complete`.',
          },
          currency: { type: 'string', minLength: 3, maxLength: 3, example: 'DZD' },
        },
      },
      { action: 'complete', amountMinor: 800000, currency: 'DZD' },
    ),
    responses: { ...ok(ref('AssistanceRequest')), ...errors() },
  });

  // -- Supplier - profile, branches, verification -----------------------
  set('/v1/supplier/profile', 'patch', {
    tags: ['Supplier · Business'],
    summary: 'Edit the business profile',
    description: [
      'The edit pencil. The business is resolved FROM YOUR TOKEN — there is',
      'deliberately no route that names which supplier to edit, so a supplier',
      'id is not something a caller can supply here.',
      '',
      '`null` clears a field, an absent key leaves it alone. The two are',
      'different answers: without the first, a description would be permanent',
      'once written.',
      '',
      'Images are `{bucket, path}`, never URLs. Upload through',
      '`POST /v1/media/uploads` to the `supplier-media` bucket and send the',
      'path back; the object must be in your own upload namespace.',
      '',
      '`lat` and `lng` move together or not at all, and both null drops the pin.',
      '',
      'NOT editable here, on purpose: `isVerified` (awarded by JustGo),',
      '`rating` (earned from customers) and `verticalKey` (it decides the',
      'catalogue and the matching rules, so changing it is a re-registration).',
      '',
      '422 `SUPPLIER_CLOSED` once the business has been closed.',
    ].join('\n'),
    requestBody: body(
      {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 200 },
          description: { type: 'string', maxLength: 5000, nullable: true },
          phone: { type: 'string', maxLength: 32, nullable: true },
          email: { type: 'string', maxLength: 200, nullable: true },
          city: { type: 'string', maxLength: 120, nullable: true },
          country: { type: 'string', minLength: 2, maxLength: 2, nullable: true },
          address: { type: 'string', maxLength: 300, nullable: true },
          lat: { type: 'number', nullable: true },
          lng: { type: 'number', nullable: true },
          isOpen: { type: 'boolean', description: 'Open right now. Closing for good is DELETE.' },
          hours: { ...ref('OpeningHours'), nullable: true },
          logo: { ...ref('MediaRef'), nullable: true },
          cover: { ...ref('MediaRef'), nullable: true },
          profile: { type: 'object', additionalProperties: true },
        },
      },
      {
        description: 'Pieces detachees toutes marques, livraison Alger.',
        phone: '+213 555 00 11 22',
        hours: { mon: [{ from: '09:00', to: '17:00' }] },
        logo: { bucket: 'supplier-media', path: '8f1c.../1730300000_logo.png' },
      },
    ),
    responses: { ...ok(ref('Supplier')), ...errors() },
  });
  set('/v1/supplier/profile', 'delete', {
    tags: ['Supplier · Business'],
    summary: 'Close the business',
    description: [
      'A SOFT CLOSE. The row stays, because orders, invoices, reservations and',
      'reviews all point at it and a gapless fiscal series may not reference a',
      'seller that no longer exists. What goes away is visibility: a closed',
      'business leaves discovery, the directory and quote fan-out, and can no',
      'longer be edited.',
      '',
      'Irreversible from the app. Re-opening is an ops decision.',
    ].join('\n'),
    responses: { ...ok(ref('Supplier')), ...errors() },
  });
  set('/v1/supplier/{id}/verification', 'patch', {
    tags: ['Supplier · Business'],
    summary: 'Award or withdraw the verified badge (ops)',
    description: [
      'Requires `platform.admin`. This is the ONLY route that touches the',
      'badge, and it names the supplier explicitly — unlike every other write',
      'under `/v1/supplier`, which resolves the business from the caller.',
      '',
      'A badge the subject can award itself tells a reader nothing, which is',
      'why no owner-facing route can reach this field.',
      '',
      'Withdrawable with `{"verified": false}`: a business that lost its',
      'registration must not keep the mark that says we checked it.',
      '',
      '`note` is an internal record of what was checked. It comes back on',
      'this response and on no other read.',
    ].join('\n'),
    requestBody: body(
      {
        type: 'object',
        required: ['verified'],
        properties: {
          verified: { type: 'boolean' },
          note: { type: 'string', maxLength: 1000 },
        },
      },
      { verified: true, note: 'RC + NIF seen 2026-10-30' },
    ),
    responses: { ...ok(ref('Supplier')), ...errors() },
  });

  set('/v1/supplier/branches', 'get', {
    tags: ['Supplier · Business'],
    summary: 'Branches',
    description:
      'Closed branches are excluded unless `includeClosed=true`. Ordered by creation, which gives a picker that does not reshuffle between reads.',
    responses: { ...ok(listOf('Branch')), ...errors() },
  });
  set('/v1/supplier/branches', 'post', {
    tags: ['Supplier · Business'],
    summary: 'Open a branch',
    description:
      'The first branch flips `isMultiBranch` on the supplier. That flag is DERIVED from the branch count now, not declared at registration — two sources for one fact is how they came to disagree.',
    requestBody: body(
      {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', maxLength: 200 },
          address: { type: 'string', maxLength: 300 },
          city: { type: 'string', maxLength: 120 },
          country: { type: 'string', minLength: 2, maxLength: 2 },
          phone: { type: 'string', maxLength: 32 },
          lat: { type: 'number' },
          lng: { type: 'number' },
          hours: ref('OpeningHours'),
          isOpen: { type: 'boolean' },
        },
      },
      { name: 'Succursale Bab Ezzouar', city: 'Alger', country: 'DZ' },
    ),
    responses: {
      '201': { description: 'Created', content: { 'application/json': { schema: ref('Branch') } } },
      ...errors(),
    },
  });
  set('/v1/supplier/branches/{id}', 'patch', {
    tags: ['Supplier · Business'],
    summary: 'Edit a branch',
    description:
      'Same null-clears-it rule as the supplier profile. A branch of another business is a 404 rather than a 403 — a 403 would confirm the id is real.',
    requestBody: body({
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 200 },
        address: { type: 'string', maxLength: 300, nullable: true },
        city: { type: 'string', maxLength: 120, nullable: true },
        country: { type: 'string', minLength: 2, maxLength: 2, nullable: true },
        phone: { type: 'string', maxLength: 32, nullable: true },
        lat: { type: 'number', nullable: true },
        lng: { type: 'number', nullable: true },
        hours: { ...ref('OpeningHours'), nullable: true },
        isOpen: { type: 'boolean' },
      },
    }),
    responses: { ...ok(ref('Branch')), ...errors() },
  });
  set('/v1/supplier/branches/{id}', 'delete', {
    tags: ['Supplier · Business'],
    summary: 'Close a branch',
    description:
      'Soft, like closing a business: a session token issued earlier can already carry this branch id, and products reference it.',
    responses: { ...ok(ref('Branch')), ...errors() },
  });

  // -- Reviews ----------------------------------------------------------
  set('/v1/suppliers/{id}/reviews', 'get', {
    tags: ['Reviews'],
    summary: 'Reviews of a business',
    description: [
      'Public — a rating nobody can read is not a rating.',
      '',
      'Newest first, keyset-paginated with `cursor`. `summary` carries the',
      'whole business average and count, not this page, so a profile header',
      'renders from one call.',
      '',
      'The paths here are PLURAL because they are about a NAMED business,',
      'unlike everything under `/v1/supplier`, which always means "the',
      'business I am".',
    ].join('\n'),
    security: [],
    responses: { ...ok(ref('ReviewPage')), ...errors() },
  });
  set('/v1/suppliers/{id}/reviews/me', 'get', {
    tags: ['Reviews'],
    summary: 'My review of this business, and whether I may write one',
    description:
      'Both answers in one call, because the app needs both to decide whether to draw a write button, an edit button or nothing at all.',
    responses: {
      '200': {
        description: 'OK',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                review: { ...ref('Review'), nullable: true },
                mayReview: {
                  type: 'boolean',
                  description: 'True once an order or a reservation with this business has completed.',
                },
              },
            },
          },
        },
      },
      ...errors(),
    },
  });
  set('/v1/suppliers/{id}/reviews', 'post', {
    tags: ['Reviews'],
    summary: 'Review a business',
    description: [
      'Requires `review.write`, AND a completed dealing: 422',
      '`NO_COMPLETED_DEALING` unless an order or a reservation with this',
      'business has reached `completed`. An open review box is a review box',
      'full of competitors, and requiring a completed dealing is the only',
      'defence that survives contact with a real market.',
      '',
      'One live review per person per business — 422 `ALREADY_REVIEWED`',
      'otherwise. Change your mind with `PATCH /v1/reviews/{id}`.',
      '',
      'The average on the supplier moves in the same transaction, so the',
      'number above the list can never disagree with the list.',
    ].join('\n'),
    requestBody: body(
      {
        type: 'object',
        required: ['rating'],
        properties: {
          rating: { type: 'integer', minimum: 1, maximum: 5 },
          body: { type: 'string', maxLength: 2000 },
        },
      },
      { rating: 5, body: 'Piece trouvee en une heure, montage impeccable.' },
    ),
    responses: {
      '201': { description: 'Created', content: { 'application/json': { schema: ref('Review') } } },
      ...errors(),
    },
  });
  set('/v1/reviews/{id}', 'patch', {
    tags: ['Reviews'],
    summary: 'Edit your review',
    description:
      'Yours only — 404 otherwise. The average moves by exactly the difference, never by a re-aggregate.',
    requestBody: body({
      type: 'object',
      properties: {
        rating: { type: 'integer', minimum: 1, maximum: 5 },
        body: { type: 'string', maxLength: 2000, nullable: true },
      },
    }),
    responses: { ...ok(ref('Review')), ...errors() },
  });
  set('/v1/reviews/{id}', 'delete', {
    tags: ['Reviews'],
    summary: 'Retract your review',
    description:
      'The average drops by exactly what this review contributed, and you are free to write a new one — which is the point when a shop has put something right. The row is kept, so a reply or a complaint that refers to it does not go with it.',
    responses: { ...ok(ref('Review')), ...errors() },
  });
  set('/v1/reviews/{id}/takedown', 'post', {
    tags: ['Reviews'],
    summary: 'Take a review down (ops)',
    description:
      'Any review, with a stated reason. Requires `platform.admin`. The reason is stored: a business that loses a one-star is entitled to a record of why it went.',
    requestBody: body({
      type: 'object',
      required: ['reason'],
      properties: { reason: { type: 'string', maxLength: 500 } },
    }),
    responses: { ...ok(ref('Review')), ...errors() },
  });
  set('/v1/reviews/{id}/reply', 'put', {
    tags: ['Reviews'],
    summary: 'Answer a review about your business',
    description: [
      'One answer per review. PUT, not POST: a second call replaces the first,',
      'so a retried request cannot turn a review page into a thread — which is',
      'how every bad review becomes an argument conducted in public.',
      '',
      'Only the business under review may answer; the supplier is resolved',
      'from your token and compared, never taken from the body.',
    ].join('\n'),
    requestBody: body(
      { type: 'object', required: ['body'], properties: { body: { type: 'string', maxLength: 2000 } } },
      { body: 'Merci, a bientot. Pour le retard: notre fournisseur a livre en retard ce jour-la.' },
    ),
    responses: { ...ok(ref('Review')), ...errors() },
  });

  // -- Me ---------------------------------------------------------------
  set('/v1/me', 'delete', {
    tags: ['Me'],
    summary: 'Close this account',
    description: [
      'ANONYMISATION, NOT DELETION, and the difference is deliberate.',
      '',
      'The name, email, phone, date of birth, city and avatar are blanked and',
      'every role is dropped — so the person disappears from the feed, from',
      'messages and from reviews, and the next sign-in reaches nothing. The',
      'row itself stays, because orders, reservations and reclamations belong',
      'to the other party as much as to this one: deleting it would destroy a',
      'supplier record of sales they made.',
      '',
      '**Invoices and the other sealed documents keep the name they were',
      'issued under.** They render from a snapshot taken at issue, signed over',
      'their exact bytes, under a number in a gapless fiscal series. A tax',
      'document is not ours to rewrite, and editing the bytes would break the',
      'signature that proves nobody has.',
      '',
      '422 `ACCOUNT_OWNS_BUSINESS` while the account still acts for a',
      'supplier — close the business first.',
      '',
      'Idempotent, and irreversible. A session token already issued keeps',
      'working until it expires, because permissions are baked into it at',
      'exchange: drop the token client-side as soon as this returns.',
    ].join('\n'),
    responses: { ...ok(ref('Account')), ...errors() },
  });

  // -- Social - pin and share -------------------------------------------
  set('/v1/posts/{id}/share', 'post', {
    tags: ['Social'],
    summary: 'Share a post',
    description:
      'Idempotent and NOT retractable: a share describes something that already happened outside the app, so there is nothing to undo. One row per (post, account), which is what keeps the count a reach number rather than something a loop can inflate.',
    requestBody: {
      required: false,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              channel: { type: 'string', enum: ['link', 'whatsapp', 'facebook', 'other'] },
            },
          },
          example: { channel: 'whatsapp' },
        },
      },
    },
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}/pin', 'put', {
    tags: ['Social'],
    summary: 'Pin a post to the top of your page',
    description: [
      'One pin per business and one per person. Pinning another releases the',
      'previous one in the same transaction, so there is never a moment with',
      'two.',
      '',
      'WHICH pin a post occupies is read from the post: one written on behalf',
      'of a business takes that business slot, a personal one takes its',
      'author. Your own posts only — 404 otherwise.',
      '',
      'PUT because there is one pin and this replaces whatever held it, so a',
      'retry leaves the same state.',
      '',
      'Pass `pinnedFirst=true` to `GET /v1/feed` with `author` or `supplier`',
      'to read a timeline with its pin at the front. It is opt-in: on the',
      'global feed, "pinned first" would put every business pin ahead of',
      'everything written today, which is an advertising board, not a feed.',
    ].join('\n'),
    responses: { ...ok(ref('Post')), ...errors() },
  });
  set('/v1/posts/{id}/pin', 'delete', {
    tags: ['Social'],
    summary: 'Unpin a post',
    responses: { ...ok(ref('Post')), ...errors() },
  });

  set('/v1/health', 'get', {
    tags: ['Health'],
    summary: 'Liveness probe',
    security: [],
    responses: { '200': { description: 'OK' } },
  });
}

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('JustGo Backend API')
    .setDescription(DESCRIPTION)
    .setVersion('1.0.0-phase1')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'supabase-jwt')
    .addServer('/', 'Current host')
    /*
      EVERY tag used by an operation must be declared here, and in the
      order the reader should meet them. Swagger UI sorts groups by this
      list and dumps undeclared tags into an unlabelled block at the
      bottom of the page - which is where `Auth` and the support override
      had been sitting, present in the spec and invisible on the screen.
      `openapi-coverage.spec.ts` now fails on an undeclared tag.
    */
    .addTag('Auth', 'Exchange a GoTrue token for a JustGo session token.')
    .addTag('Me')
    .addTag('Client · Requests')
    .addTag('Catalogue')
    .addTag('Supplier · Inbox')
    .addTag('Supplier · Business')
    .addTag('Orders')
    .addTag('Client · Garage')
    .addTag('Client · Discovery')
    .addTag('Client · Marketplace')
    .addTag('Client · Fulfilment')
    .addTag('Supplier · Calendar')
    .addTag('Social')
    .addTag('Reviews')
    .addTag('Reclamations')
    .addTag('Driver')
    .addTag('Messaging')
    .addTag('Documents')
    .addTag('Media')
    .addTag('Notifications')
    .addTag(
      'Ops',
      'Platform and support desk. Each endpoint is gated on its own permission, ' +
        'never on a blanket admin role.',
    )
    .addTag('Health')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  document.components = document.components ?? {};
  document.components.schemas = {
    ...((document.components.schemas as Record<string, unknown>) ?? {}),
    ...schemas(),
  } as typeof document.components.schemas;
  // Every operation requires the bearer token unless it clears security.
  document.security = [{ 'supabase-jwt': [] }];
  enrich(document);

  return document;
}
