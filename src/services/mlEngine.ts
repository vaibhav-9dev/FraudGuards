import { TransactionType } from '../types';

export interface RawTransactionInput {
  senderId?: string;
  receiverId?: string;
  amount: number;
  currency?: string;
  type: TransactionType;
  oldBalanceOrig: number;
  newBalanceOrig?: number | null;
  oldBalanceDest: number;
  newBalanceDest?: number | null;
  step?: number;
  deviceId?: string;
  ipAddress?: string;
  location?: string;
  latitude?: number;
  longitude?: number;
  dataSource?: string;
  isSimulatedDemo?: boolean;
  idempotencyKey?: string;
}

const VALID_CHANNELS: TransactionType[] = ['PAYMENT', 'TRANSFER', 'CASH_OUT', 'DEBIT', 'CASH_IN'];

/**
 * Client-side input validation prior to dispatching to the FastAPI ML inference service.
 * All model scoring, calibration, policy rule evaluation, and ablation explanations
 * run exclusively on the backend against the trained scikit-learn artifacts.
 */
export function validateTransactionInput(input: RawTransactionInput): string | null {
  if (!VALID_CHANNELS.includes(input.type)) {
    return `Unsupported transaction channel "${input.type}".`;
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return 'Transaction amount must be a finite number greater than 0.';
  }
  if (!Number.isFinite(input.oldBalanceOrig) || input.oldBalanceOrig < 0) {
    return 'Origin pre-transaction balance must be a finite number >= 0.';
  }
  if (!Number.isFinite(input.oldBalanceDest) || input.oldBalanceDest < 0) {
    return 'Destination pre-transaction balance must be a finite number >= 0.';
  }
  if (
    input.newBalanceOrig !== undefined &&
    input.newBalanceOrig !== null &&
    (!Number.isFinite(input.newBalanceOrig) || input.newBalanceOrig < 0)
  ) {
    return 'Optional origin post-settlement balance must be >= 0.';
  }
  if (
    input.newBalanceDest !== undefined &&
    input.newBalanceDest !== null &&
    (!Number.isFinite(input.newBalanceDest) || input.newBalanceDest < 0)
  ) {
    return 'Optional destination post-settlement balance must be >= 0.';
  }
  return null;
}
