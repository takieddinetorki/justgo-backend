import { Inject, Injectable, Logger } from '@nestjs/common';
import { BusinessRuleError, type AccountId, type VehicleId } from '@justgo/kernel';
import {
  CATALOGUE_PORT,
  ENTITLEMENTS_PORT,
  type CataloguePort,
  type EntitlementsPort,
} from '@justgo/contracts';
import type { VehiclesPort } from '../contract/vehicles.port';
import type {
  AddMaintenanceTaskDTO,
  AddVehicleDTO,
  HealthEntryDTO,
  MaintenanceTaskDTO,
  MileageHistoryEntryDTO,
  NotificationAccessDTO,
  UpdateVehicleDTO,
  VehicleDTO,
} from '../contract/dto';
import { PgVehiclesRepository } from '../infra/pg-vehicles.repository';

export const VEHICLES_REPOSITORY = Symbol('VEHICLES_REPOSITORY');

@Injectable()
export class VehiclesService implements VehiclesPort {
  private readonly logger = new Logger(VehiclesService.name);

  constructor(
    @Inject(VEHICLES_REPOSITORY) private readonly repo: PgVehiclesRepository,
    @Inject(CATALOGUE_PORT) private readonly catalogue: CataloguePort,
    /*
      Non-optional on purpose. A limit that silently resolves to null is
      no limit at all, and this is the seam the paywall will hang off — a
      mis-wired app should refuse to boot, not quietly hand out cars.
    */
    @Inject(ENTITLEMENTS_PORT) private readonly entitlements: EntitlementsPort,
  ) {}

  /**
   * Refuse the NEXT car once the account is at its limit.
   *
   * Counted at the moment of adding rather than cached: the limit is what
   * support raises when somebody asks or pays, and a stale count would
   * refuse a car they are now entitled to.
   *
   * Cars already owned are never touched. A limit lowered beneath what an
   * account holds stops the next one and leaves the rest alone — taking
   * somebody's cars away because a plan changed is not a thing this
   * should ever do by itself.
   *
   * `null` is unlimited; see EntitlementsPort for why that is spelled out
   * rather than implied by a zero or a missing row.
   */
  private async assertRoomForAnother(ownerAccountId: AccountId): Promise<void> {
    const limit = await this.entitlements.vehicleLimitFor(String(ownerAccountId));
    if (limit === null) return;

    const owned = await this.repo.list(ownerAccountId);
    if (owned.length < limit) return;

    throw new BusinessRuleError(
      'VEHICLE_LIMIT_REACHED',
      limit === 1
        ? 'This account may hold one vehicle.'
        : `This account may hold ${limit} vehicles.`,
      { limit, owned: owned.length },
    );
  }

  /**
   * Resolve the KType at garage setup and store only the returned IDs (§10.1).
   * Resolution is best-effort: TecDoc being down must not block adding a car
   * (§10.5) — the resilient adapter already degrades, and we swallow the rest.
   */
  private async resolveTecDoc(
    input: AddVehicleDTO,
  ): Promise<{ manufacturerId: number | null; modelId: number | null; kType: number | null }> {
    const none = { manufacturerId: null, modelId: null, kType: null };
    if (input.resolveTecDoc === false || !input.brand) return none;
    try {
      const candidates = await this.catalogue.resolveVehicle({
        manufacturer: input.brand,
        model: input.model,
        year: input.year,
      });
      const best = candidates[0];
      return best
        ? { manufacturerId: best.manufacturerId, modelId: best.modelId, kType: best.kType }
        : none;
    } catch (error) {
      this.logger.warn(`KType resolution failed for ${input.brand} ${input.model ?? ''}: ${(error as Error).message}`);
      return none;
    }
  }

  async add(ownerAccountId: AccountId, input: AddVehicleDTO): Promise<VehicleDTO> {
    if (!input.brand && !input.name && !input.vin) {
      throw new BusinessRuleError('VEHICLE_UNDESCRIBED', 'A vehicle needs at least a name, brand, or VIN');
    }
    await this.assertRoomForAnother(ownerAccountId);
    const tecdoc = await this.resolveTecDoc(input);
    return this.repo.insert(ownerAccountId, input, tecdoc);
  }

  list(ownerAccountId: AccountId): Promise<VehicleDTO[]> {
    return this.repo.list(ownerAccountId);
  }

  get(ownerAccountId: AccountId, vehicleId: VehicleId): Promise<VehicleDTO> {
    return this.repo.find(ownerAccountId, vehicleId);
  }

  update(ownerAccountId: AccountId, vehicleId: VehicleId, patch: UpdateVehicleDTO): Promise<VehicleDTO> {
    return this.repo.update(ownerAccountId, vehicleId, patch);
  }

  remove(ownerAccountId: AccountId, vehicleId: VehicleId): Promise<void> {
    return this.repo.remove(ownerAccountId, vehicleId);
  }

  setMileage(ownerAccountId: AccountId, vehicleId: VehicleId, mileageKm: number): Promise<VehicleDTO> {
    if (!Number.isInteger(mileageKm) || mileageKm < 0) {
      throw new BusinessRuleError('INVALID_MILEAGE', 'Mileage must be a non-negative integer');
    }
    /*
      The "not lower than what we hold" rule is NOT checked here. It needs
      the current value under a row lock, which only the repository's
      transaction has — checking it here would read the value, let another
      request write, and then write over it.
    */
    return this.repo.setMileage(ownerAccountId, vehicleId, mileageKm);
  }

  listMileageHistory(
    ownerAccountId: AccountId,
    vehicleId: VehicleId,
    limit?: number,
  ): Promise<MileageHistoryEntryDTO[]> {
    return this.repo.listMileageHistory(ownerAccountId, vehicleId, limit);
  }

  overrideMileage(input: {
    vehicleId: VehicleId;
    mileageKm: number;
    actorAccountId: AccountId;
    reason: string;
  }): Promise<VehicleDTO> {
    if (!Number.isInteger(input.mileageKm) || input.mileageKm < 0) {
      throw new BusinessRuleError('INVALID_MILEAGE', 'Mileage must be a non-negative integer');
    }
    /*
      A reason is required and goes in the log. Nothing reads it back
      today, but a correction with no stated cause is indistinguishable
      from an operator quietly editing an odometer.
    */
    if (input.reason.trim().length === 0) {
      throw new BusinessRuleError('REASON_REQUIRED', 'A mileage correction needs a reason');
    }
    this.logger.log(
      `mileage override on vehicle ${input.vehicleId} -> ${input.mileageKm} by ` +
        `${input.actorAccountId}: ${input.reason}`,
    );
    return this.repo.overrideMileage(input);
  }

  notificationAccess(accountId: AccountId): Promise<NotificationAccessDTO> {
    return this.repo.notificationAccess(accountId);
  }

  async addMaintenanceTask(
    ownerAccountId: AccountId,
    vehicleId: VehicleId,
    input: AddMaintenanceTaskDTO,
  ): Promise<MaintenanceTaskDTO> {
    await this.repo.find(ownerAccountId, vehicleId); // ownership check
    return this.repo.addTask(vehicleId, input);
  }

  async listMaintenance(ownerAccountId: AccountId, vehicleId: VehicleId): Promise<MaintenanceTaskDTO[]> {
    await this.repo.find(ownerAccountId, vehicleId);
    return this.repo.listTasks(vehicleId);
  }

  async listHealth(ownerAccountId: AccountId, vehicleId: VehicleId): Promise<HealthEntryDTO[]> {
    await this.repo.find(ownerAccountId, vehicleId);
    return this.repo.listHealth(vehicleId);
  }

  sweepDueMaintenance(now: Date = new Date()): Promise<number> {
    return this.repo.sweepDue(now);
  }
}
