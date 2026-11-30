import { Transaction } from '../types';
import { DatasetService, IngestedRecord } from './datasetService';
import { RawTransactionInput } from './mlEngine';
import { StorageService } from './storage';

export type StreamStatus = 'IDLE' | 'RUNNING' | 'PAUSED';

export type WebSocketStatus = 'CONNECTED' | 'RECONNECTING' | 'DISCONNECTED';

export interface InjectionPreset {
  name: string;
  category: 'ATTACK' | 'ANOMALY' | 'CONTROL';
  description: string;
  payload: RawTransactionInput;
}

export class StreamSimulator {
  private static instance: StreamSimulator;
  private status: StreamStatus = 'IDLE';
  private wsStatus: WebSocketStatus = 'CONNECTED';
  private timerId: number | null = null;
  private inFlight = false;
  private lastError: string | null = null;

  private storage: StorageService;
  private listeners: Set<(tx: Transaction) => void> = new Set();
  private statusListeners: Set<(status: StreamStatus) => void> = new Set();
  private wsListeners: Set<(status: WebSocketStatus) => void> = new Set();
  private errorListeners: Set<(error: string | null) => void> = new Set();

  private txCountInCurrentSecond = 0;
  private lastTpsCheckTime = Date.now();
  private currentTPS = 0;

  private constructor() {
    this.storage = StorageService.getInstance();
  }

  public static getInstance(): StreamSimulator {
    if (!StreamSimulator.instance) {
      StreamSimulator.instance = new StreamSimulator();
    }
    return StreamSimulator.instance;
  }

  public getStatus(): StreamStatus {
    return this.status;
  }

  public getWebSocketStatus(): WebSocketStatus {
    return this.wsStatus;
  }

  public getCurrentTPS(): number {
    return this.currentTPS;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public subscribe(listener: (tx: Transaction) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public subscribeStatus(listener: (status: StreamStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  public subscribeWebSocket(listener: (status: WebSocketStatus) => void): () => void {
    this.wsListeners.add(listener);
    listener(this.wsStatus);
    return () => this.wsListeners.delete(listener);
  }

  public subscribeError(listener: (error: string | null) => void): () => void {
    this.errorListeners.add(listener);
    listener(this.lastError);
    return () => this.errorListeners.delete(listener);
  }

  private notifyStatus() {
    this.statusListeners.forEach((fn) => fn(this.status));
  }

  private notifyWsStatus() {
    this.wsListeners.forEach((fn) => fn(this.wsStatus));
  }

  private setLastError(error: string | null) {
    this.lastError = error;
    this.errorListeners.forEach((fn) => fn(error));
  }

  public async verifyBackendConnection(): Promise<void> {
    this.wsStatus = 'RECONNECTING';
    this.notifyWsStatus();
    await this.storage.syncFromBackend();
    const { status } = this.storage.getBackendStatus();
    this.wsStatus = status === 'CONNECTED' ? 'CONNECTED' : 'DISCONNECTED';
    this.notifyWsStatus();
  }

  public hasDataset(): boolean {
    return DatasetService.getInstance().hasDataset();
  }

  public start(): boolean {
    if (!this.hasDataset()) {
      return false;
    }
    if (this.status === 'RUNNING') return true;
    this.setLastError(null);
    this.status = 'RUNNING';
    this.notifyStatus();
    this.scheduleNextTick();
    return true;
  }

  public pause(): void {
    if (this.status !== 'RUNNING') return;
    this.status = 'PAUSED';
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.currentTPS = 0;
    this.notifyStatus();
  }

  public stop(): void {
    this.status = 'IDLE';
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    this.currentTPS = 0;
    this.notifyStatus();
  }

  private scheduleNextTick() {
    if (this.status !== 'RUNNING') return;
    const config = this.storage.getConfig();
    const rate = Math.max(1, Math.min(20, config.generationRatePerSec || 2));
    const intervalMs = Math.round(1000 / rate);

    this.timerId = window.setTimeout(async () => {
      if (this.status !== 'RUNNING') return;
      if (!this.inFlight) {
        this.inFlight = true;
        try {
          await this.generateAndProcessTransaction();
        } finally {
          this.inFlight = false;
        }
      }
      if (this.status === 'RUNNING') {
        this.scheduleNextTick();
      }
    }, intervalMs);
  }

  private async generateAndProcessTransaction(): Promise<void> {
    const record = DatasetService.getInstance().getNextRecord();
    if (!record) {
      this.pause();
      return;
    }

    const input: RawTransactionInput = {
      amount: record.amount,
      type: record.type,
      oldBalanceOrig: record.oldBalanceOrig,
      newBalanceOrig: record.newBalanceOrig,
      oldBalanceDest: record.oldBalanceDest,
      newBalanceDest: record.newBalanceDest,
      step: record.step,
      senderId: record.senderId,
      receiverId: record.receiverId,
      dataSource: 'SIMULATED_REPLAY',
      isSimulatedDemo: true,
    };

    try {
      await this.processRawInput(input);
    } catch (err: any) {
      this.setLastError(err?.message || 'Backend scoring failed; replay stream paused.');
      this.wsStatus = 'DISCONNECTED';
      this.notifyWsStatus();
      this.pause();
    }
  }

  public async injectDatasetRecord(record: IngestedRecord): Promise<Transaction> {
    const input: RawTransactionInput = {
      amount: record.amount,
      type: record.type,
      oldBalanceOrig: record.oldBalanceOrig,
      newBalanceOrig: record.newBalanceOrig,
      oldBalanceDest: record.oldBalanceDest,
      newBalanceDest: record.newBalanceDest,
      step: record.step,
      senderId: record.senderId,
      receiverId: record.receiverId,
      dataSource: 'SIMULATED_REPLAY',
      isSimulatedDemo: true,
    };
    return this.processRawInput(input);
  }

  public async injectTransaction(input: RawTransactionInput): Promise<Transaction> {
    const payload: RawTransactionInput = {
      ...input,
      dataSource: input.dataSource || 'MANUAL_INJECTION',
      isSimulatedDemo: input.isSimulatedDemo ?? false,
    };
    return this.processRawInput(payload);
  }

  public async injectBatchTransactions(inputs: RawTransactionInput[]): Promise<Transaction[]> {
    const normalized = inputs.map((item) => ({
      ...item,
      dataSource: item.dataSource || 'BATCH',
      isSimulatedDemo: item.isSimulatedDemo ?? true,
    }));
    this.setLastError(null);
    const results = await this.storage.submitBatchTransactions(normalized);
    this.wsStatus = 'CONNECTED';
    this.notifyWsStatus();
    results.forEach((tx) => {
      this.txCountInCurrentSecond++;
      this.listeners.forEach((listener) => {
        try {
          listener(tx);
        } catch (e) {
          console.error('Error in transaction listener:', e);
        }
      });
    });
    this.updateTpsCounter();
    return results;
  }

  private updateTpsCounter() {
    const now = Date.now();
    if (now - this.lastTpsCheckTime >= 1000) {
      this.currentTPS = this.txCountInCurrentSecond;
      this.txCountInCurrentSecond = 0;
      this.lastTpsCheckTime = now;
    }
  }

  private async processRawInput(input: RawTransactionInput): Promise<Transaction> {
    this.setLastError(null);
    const evaluatedTx = await this.storage.submitTransaction(input);
    this.wsStatus = 'CONNECTED';
    this.notifyWsStatus();

    this.txCountInCurrentSecond++;
    this.updateTpsCounter();

    this.listeners.forEach((listener) => {
      try {
        listener(evaluatedTx);
      } catch (e) {
        console.error('Error in transaction listener:', e);
      }
    });

    return evaluatedTx;
  }

  public getAvailablePresets(): InjectionPreset[] {
    return [
      {
        name: 'PaySim #3: $181.00 Ground Truth Account Drain',
        category: 'ATTACK',
        description:
          'PaySim Step 1 Fraud (C1305486145 -> C553264065): 100% pre-auth origin balance liquidation to zero-balance destination.',
        payload: {
          type: 'TRANSFER',
          amount: 181.0,
          oldBalanceOrig: 181.0,
          oldBalanceDest: 0.0,
          step: 1,
          senderId: 'C1305486145',
          receiverId: 'C553264065',
        },
      },
      {
        name: 'PaySim #17: $1,277,212.77 High-Value Siphon',
        category: 'ATTACK',
        description:
          'PaySim Step 1 Fraud (C467632528 -> C716083600): High-value $1.27M transfer draining entire pre-tx origin balance.',
        payload: {
          type: 'TRANSFER',
          amount: 1277212.77,
          oldBalanceOrig: 1277212.77,
          oldBalanceDest: 0.0,
          step: 1,
          senderId: 'C467632528',
          receiverId: 'C716083600',
        },
      },
      {
        name: 'PaySim #32: $10,000,000.00 Catastrophic Siphon',
        category: 'ATTACK',
        description:
          'PaySim Step 9 Fraud (C1900366749 -> C997089723): $10M full balance liquidation.',
        payload: {
          type: 'TRANSFER',
          amount: 10000000.0,
          oldBalanceOrig: 10000000.0,
          oldBalanceDest: 0.0,
          step: 9,
          senderId: 'C1900366749',
          receiverId: 'C997089723',
        },
      },
      {
        name: 'PaySim #23: $158,862.27 Step 4 Cash-Out',
        category: 'ATTACK',
        description:
          'PaySim Step 4 Fraud (C1427829851 -> C43869769): Full origin drain via CASH_OUT channel.',
        payload: {
          type: 'CASH_OUT',
          amount: 158862.27,
          oldBalanceOrig: 158862.27,
          oldBalanceDest: 0.0,
          step: 4,
          senderId: 'C1427829851',
          receiverId: 'C43869769',
        },
      },
      {
        name: 'PaySim #1: $9,839.64 Merchant Payment (Control)',
        category: 'CONTROL',
        description:
          'PaySim Step 1 Legitimate (C1231006815 -> M1979787155): Standard consumer checkout to merchant.',
        payload: {
          type: 'PAYMENT',
          amount: 9839.64,
          oldBalanceOrig: 170136.0,
          oldBalanceDest: 0.0,
          step: 1,
          senderId: 'C1231006815',
          receiverId: 'M1979787155',
        },
      },
    ];
  }
}
