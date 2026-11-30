import {
  AlertSeverity,
  AlertStatus,
  AuditLogEntry,
  BackendEvaluationData,
  CasePriority,
  CaseResolution,
  CaseStatus,
  CustomerRiskProfile,
  ExternalAdapterStatus,
  FraudAlert,
  FraudCase,
  LatencyTelemetry,
  OperationalMetrics,
  SystemConfig,
  SystemHealthMetrics,
  Transaction,
  UserProfile,
} from '../types';
import {
  apiClient,
  ApiError,
  BackendLatencyTelemetry,
  BackendOperationalMetrics,
} from './apiClient';
import { RawTransactionInput, validateTransactionInput } from './mlEngine';
import { NotificationService } from './notificationService';

const STORAGE_KEYS = {
  CONFIG: 'fraudguard_ui_config_v5',
  CURRENT_USER: 'fraudguard_current_user_v5',
};

export type BackendConnectionStatus = 'CONNECTING' | 'CONNECTED' | 'MODEL_UNAVAILABLE' | 'OFFLINE';

export const DEFAULT_USERS: UserProfile[] = [
  {
    id: 'USR-001',
    name: 'Sarah Chen, CAMS',
    email: 'admin@fraudguard.local',
    role: 'ADMIN',
    department: 'Financial Crime Risk Operations',
  },
  {
    id: 'USR-002',
    name: 'Marcus Vance',
    email: 'analyst@fraudguard.local',
    role: 'FRAUD_ANALYST',
    department: 'Real-Time Surveillance Desk',
  },
  {
    id: 'USR-003',
    name: 'Elena Rostova',
    email: 'investigator@fraudguard.local',
    role: 'INVESTIGATOR',
    department: 'Special Investigations Unit (SIU)',
  },
  {
    id: 'USR-004',
    name: 'Compliance Auditor',
    email: 'readonly@fraudguard.local',
    role: 'READ_ONLY',
    department: 'Regulatory Compliance Audit',
  },
];

export const DEFAULT_CONFIG: SystemConfig = {
  gbdtWeight: 0.70,
  iforestWeight: 0.30,
  flagThreshold: 0.45,
  blockThreshold: 0.75,
  generationRatePerSec: 2,
  streamingEngine: 'INTERNAL_WEBSOCKET',
  kafkaBrokerUrl: 'localhost:9092',
  kafkaTopic: 'payment-transactions',
  backendApiUrl: '',
  autoResolveLowAlerts: false,
  refreshIntervalMs: 2000,
  dataRetentionDays: 90,
  enableSimulatedActionBlockedPayments: true,
  notifications: {
    enableInApp: true,
    enableBrowserPush: false,
    enableEmail: false,
    smtpServer: 'smtp.sendgrid.net',
    smtpPort: 587,
    smtpRecipient: 'fraud-alerts@company.internal',
    enableTelegram: false,
    telegramChatId: '@fraudguard_alerts_channel',
    enableSms: false,
    smsRecipientPhone: '',
    alertCooldownMinutes: 5,
    minSeverityForExternalPush: 'HIGH',
  },
};

export class StorageService {
  private static instance: StorageService;

  private transactions: Transaction[] = [];
  private totalTransactionsCount = 0;
  private alerts: FraudAlert[] = [];
  private cases: FraudCase[] = [];
  private customers: CustomerRiskProfile[] = [];
  private auditLogs: AuditLogEntry[] = [];
  private users: UserProfile[] = DEFAULT_USERS;
  private externalAdapters: ExternalAdapterStatus[] = [];
  private modelEvaluation: BackendEvaluationData | null = null;

  private operationalMetrics: BackendOperationalMetrics | null = null;
  private backendLatency: BackendLatencyTelemetry | null = null;
  private backendHealth: SystemHealthMetrics = {
    backendReachable: false,
    status: 'CONNECTING',
    apiUptimeSeconds: 0,
    kafkaBrokerStatus: 'Not checked',
    databaseStatus: 'Unknown',
    modelLoadingStatus: 'CHECKING',
    modelVersion: 'unknown',
    featureScope: 'pre_auth',
    queueDepth: 0,
    dlqDeadLetterCount: 0,
    errorRatePercent: 0,
    throughputTPS: 0,
    p95LatencyMs: 0,
    p99LatencyMs: 0,
  };

  private backendStatus: BackendConnectionStatus = 'CONNECTING';
  private backendError: string | null = null;

  private config: SystemConfig = DEFAULT_CONFIG;
  private currentUser: UserProfile = DEFAULT_USERS[0];
  private lastAlertTimestampByCustomer: Map<string, number> = new Map();
  private changeListeners: Set<() => void> = new Set();

  private constructor() {
    this.loadUiPreferences();
    apiClient.setBaseUrl(this.config.backendApiUrl);
  }

  public static getInstance(): StorageService {
    if (!StorageService.instance) {
      StorageService.instance = new StorageService();
    }
    return StorageService.instance;
  }

  public subscribe(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private notifyChange() {
    this.changeListeners.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.error('Storage subscriber error:', e);
      }
    });
  }

  private loadUiPreferences() {
    if (typeof window === 'undefined') return;
    try {
      // Remove legacy simulated-ledger localStorage keys so fake local state never lingers
      ['v1', 'v2', 'v3', 'v4'].forEach((ver) => {
        try {
          localStorage.removeItem(`fraudguard_transactions_${ver}`);
          localStorage.removeItem(`fraudguard_alerts_${ver}`);
          localStorage.removeItem(`fraudguard_cases_${ver}`);
          localStorage.removeItem(`fraudguard_customers_${ver}`);
          localStorage.removeItem(`fraudguard_audit_logs_${ver}`);
        } catch {}
      });

      const storedConfig = localStorage.getItem(STORAGE_KEYS.CONFIG);
      if (storedConfig) {
        const parsed = JSON.parse(storedConfig);
        this.config = {
          ...DEFAULT_CONFIG,
          ...parsed,
          notifications: {
            ...DEFAULT_CONFIG.notifications,
            ...(parsed.notifications || {}),
          },
        };
      }

      const storedUser = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
      if (storedUser) {
        this.currentUser = JSON.parse(storedUser);
      }
    } catch {
      this.config = DEFAULT_CONFIG;
      this.currentUser = DEFAULT_USERS[0];
    }
  }

  private saveUiPreferences() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(this.config));
      localStorage.setItem(STORAGE_KEYS.CURRENT_USER, JSON.stringify(this.currentUser));
    } catch (e) {
      console.warn('UI preference save warning:', e);
    }
  }

  private handleBackendError(err: unknown) {
    if (err instanceof ApiError) {
      if (err.isServiceUnavailable) {
        this.backendStatus = 'MODEL_UNAVAILABLE';
        this.backendError = err.detail || 'ML model artifacts are unavailable (503).';
      } else if (err.isNetworkError) {
        this.backendStatus = 'OFFLINE';
        this.backendError = err.message;
      } else {
        this.backendError = err.detail || err.message;
      }
    } else if (err instanceof Error) {
      this.backendError = err.message;
    }
  }

  public async syncFromBackend(): Promise<void> {
    try {
      const healthResp = await apiClient.checkHealth();
      this.backendStatus = healthResp.status === 'online' ? 'CONNECTED' : 'MODEL_UNAVAILABLE';
      this.backendError = healthResp.detail || null;
    } catch (err) {
      this.handleBackendError(err);
      if (err instanceof ApiError && err.isServiceUnavailable) {
        this.backendStatus = 'MODEL_UNAVAILABLE';
        this.backendHealth = {
          ...this.backendHealth,
          backendReachable: true,
          status: 'DEGRADED',
          modelLoadingStatus: 'UNAVAILABLE_503',
        };
      } else {
        this.backendStatus = 'OFFLINE';
        this.backendHealth = {
          ...this.backendHealth,
          backendReachable: false,
          status: 'OFFLINE',
          modelLoadingStatus: 'UNREACHABLE',
        };
        this.notifyChange();
        return;
      }
    }

    const [
      txRes,
      casesRes,
      customersRes,
      auditRes,
      metricsRes,
      latencyRes,
      sysHealthRes,
      adaptersRes,
      configRes,
      evalRes,
      usersRes,
    ] = await Promise.allSettled([
      apiClient.getTransactions(200),
      apiClient.getCases(),
      apiClient.getCustomers(),
      apiClient.getAuditLogs(),
      apiClient.getOperationalMetrics(),
      apiClient.getLatencyTelemetry(),
      apiClient.getSystemHealth(),
      apiClient.getAdapters(),
      apiClient.getScoringConfig(),
      apiClient.getModelEvaluation(),
      apiClient.listUsers(),
    ]);

    const txById = new Map<string, Transaction>();
    if (txRes.status === 'fulfilled') {
      this.transactions = txRes.value.items;
      this.totalTransactionsCount = txRes.value.total;
      this.transactions.forEach((t) => txById.set(t.id, t));
    }

    const alertsRes = await Promise.allSettled([apiClient.getAlerts(txById)]);
    if (alertsRes[0].status === 'fulfilled') {
      this.alerts = alertsRes[0].value;
    }

    if (casesRes.status === 'fulfilled') {
      this.cases = casesRes.value;
    }
    if (customersRes.status === 'fulfilled') {
      this.customers = customersRes.value;
    }
    if (auditRes.status === 'fulfilled') {
      this.auditLogs = auditRes.value;
    }
    if (metricsRes.status === 'fulfilled') {
      this.operationalMetrics = metricsRes.value;
    }
    if (latencyRes.status === 'fulfilled') {
      this.backendLatency = latencyRes.value;
    }
    if (adaptersRes.status === 'fulfilled') {
      this.externalAdapters = adaptersRes.value.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        status: a.status,
        lastPing: a.lastPing,
        endpoint: a.endpoint,
        latencyMs: a.latencyMs,
        configSummary: a.endpoint,
        isConfigured: a.status === 'CONNECTED' || a.status === 'CONFIGURED',
      }));
    }
    if (configRes.status === 'fulfilled') {
      this.config = {
        ...this.config,
        gbdtWeight: configRes.value.gbdtWeight,
        iforestWeight: configRes.value.iforestWeight,
        flagThreshold: configRes.value.flagThreshold,
        blockThreshold: configRes.value.blockThreshold,
      };
      this.saveUiPreferences();
    }
    if (evalRes.status === 'fulfilled') {
      this.modelEvaluation = evalRes.value;
    } else if (evalRes.reason instanceof ApiError && evalRes.reason.isServiceUnavailable) {
      this.modelEvaluation = null;
      this.backendStatus = 'MODEL_UNAVAILABLE';
      this.backendError = evalRes.reason.detail;
    }
    if (usersRes.status === 'fulfilled' && usersRes.value.length > 0) {
      this.users = usersRes.value;
    }
    if (sysHealthRes.status === 'fulfilled') {
      const sh = sysHealthRes.value;
      const lat = this.backendLatency;
      this.backendHealth = {
        backendReachable: true,
        status: sh.status,
        apiUptimeSeconds: sh.uptime_seconds,
        kafkaBrokerStatus: sh.kafka_broker,
        databaseStatus: sh.database,
        modelLoadingStatus: sh.model_status,
        modelVersion: sh.model_version,
        featureScope: sh.feature_scope,
        queueDepth: 0,
        dlqDeadLetterCount: sh.dead_letter_queue_count,
        errorRatePercent: 0,
        throughputTPS: 0,
        p95LatencyMs: lat ? lat.p95LatencyMs : 0,
        p99LatencyMs: lat ? lat.p99LatencyMs : 0,
      };
    }

    this.notifyChange();
  }

  public getBackendStatus(): { status: BackendConnectionStatus; error: string | null } {
    return { status: this.backendStatus, error: this.backendError };
  }

  public getModelEvaluation(): BackendEvaluationData | null {
    return this.modelEvaluation;
  }

  public getUsers(): UserProfile[] {
    return [...this.users];
  }

  public getCurrentUser(): UserProfile {
    return { ...this.currentUser };
  }

  public setCurrentUser(user: UserProfile): void {
    this.currentUser = user;
    this.saveUiPreferences();
    this.notifyChange();
  }

  public getConfig(): SystemConfig {
    return { ...this.config };
  }

  public async updateConfig(newConfig: Partial<SystemConfig>): Promise<SystemConfig> {
    const merged: SystemConfig = {
      ...this.config,
      ...newConfig,
      notifications: {
        ...this.config.notifications,
        ...(newConfig.notifications || {}),
      },
    };

    const scoringChanged =
      newConfig.gbdtWeight !== undefined ||
      newConfig.iforestWeight !== undefined ||
      newConfig.flagThreshold !== undefined ||
      newConfig.blockThreshold !== undefined;

    if (scoringChanged) {
      const saved = await apiClient.updateScoringConfig({
        gbdt_weight: merged.gbdtWeight,
        iforest_weight: merged.iforestWeight,
        flag_threshold: merged.flagThreshold,
        block_threshold: merged.blockThreshold,
      });
      merged.gbdtWeight = saved.gbdtWeight;
      merged.iforestWeight = saved.iforestWeight;
      merged.flagThreshold = saved.flagThreshold;
      merged.blockThreshold = saved.blockThreshold;
    }

    this.config = merged;
    apiClient.setBaseUrl(this.config.backendApiUrl);
    this.saveUiPreferences();
    await this.syncFromBackend();
    return this.getConfig();
  }

  public async submitTransaction(input: RawTransactionInput): Promise<Transaction> {
    const validationErr = validateTransactionInput(input);
    if (validationErr) {
      throw new Error(validationErr);
    }

    try {
      const tx = await apiClient.predictTransaction(input);
      this.backendStatus = 'CONNECTED';
      this.backendError = null;
      this.maybeNotifyRisk(tx);
      await this.syncFromBackend();
      return tx;
    } catch (err) {
      this.handleBackendError(err);
      this.notifyChange();
      throw err;
    }
  }

  public async submitBatchTransactions(inputs: RawTransactionInput[]): Promise<Transaction[]> {
    for (const item of inputs) {
      const validationErr = validateTransactionInput(item);
      if (validationErr) {
        throw new Error(validationErr);
      }
    }

    try {
      const res = await apiClient.predictBatch(inputs);
      this.backendStatus = 'CONNECTED';
      this.backendError = null;
      res.transactions.forEach((tx) => this.maybeNotifyRisk(tx));
      await this.syncFromBackend();
      return res.transactions;
    } catch (err) {
      this.handleBackendError(err);
      this.notifyChange();
      throw err;
    }
  }

  private maybeNotifyRisk(tx: Transaction) {
    if (tx.isDuplicate) return;
    if (tx.decision !== 'FLAGGED' && tx.decision !== 'BLOCKED') return;

    const lastAlertTime = this.lastAlertTimestampByCustomer.get(tx.senderId) || 0;
    const cooldownMs = (this.config.notifications.alertCooldownMinutes || 5) * 60 * 1000;
    const isCooldown = Date.now() - lastAlertTime < cooldownMs && tx.decision !== 'BLOCKED';
    if (isCooldown) return;

    this.lastAlertTimestampByCustomer.set(tx.senderId, Date.now());
    const severity: AlertSeverity =
      tx.decision === 'BLOCKED' ? 'CRITICAL' : tx.ensembleScore >= 0.6 ? 'HIGH' : 'MEDIUM';

    NotificationService.getInstance().sendAlertNotification({
      txId: tx.id,
      amount: tx.amount,
      severity,
      reason: tx.decisionReason,
      score: tx.riskScore100,
      decision: tx.decision,
    });
  }

  public getTransactions(params?: {
    limit?: number;
    offset?: number;
    type?: string;
    decision?: string;
    search?: string;
  }): { transactions: Transaction[]; total: number } {
    let filtered = [...this.transactions];

    if (params?.type && params.type !== 'ALL') {
      filtered = filtered.filter((t) => t.type === params.type);
    }
    if (params?.decision && params.decision !== 'ALL') {
      filtered = filtered.filter((t) => t.decision === params.decision);
    }
    if (params?.search && params.search.trim()) {
      const q = params.search.toLowerCase().trim();
      filtered = filtered.filter(
        (t) =>
          t.id.toLowerCase().includes(q) ||
          t.senderId.toLowerCase().includes(q) ||
          t.receiverId.toLowerCase().includes(q)
      );
    }

    const limit = params?.limit || 100;
    const offset = params?.offset || 0;
    return {
      transactions: filtered.slice(offset, offset + limit),
      total: params?.type || params?.decision || params?.search ? filtered.length : this.totalTransactionsCount || filtered.length,
    };
  }

  public getTransactionById(id: string): Transaction | undefined {
    return this.transactions.find((t) => t.id === id);
  }

  public getAlerts(): FraudAlert[] {
    return [...this.alerts];
  }

  public async updateAlertStatus(alertId: string, status: AlertStatus, notes?: string): Promise<void> {
    const backendStatus: 'PENDING' | 'UNDER_REVIEW' | 'RESOLVED' | 'FALSE_POSITIVE' =
      status === 'ACKNOWLEDGED' || status === 'ESCALATED' ? 'UNDER_REVIEW' : (status as any);
    await apiClient.updateAlert(alertId, {
      status: backendStatus,
      assigned_analyst: this.currentUser.name,
      resolution_notes: notes,
    });
    await this.syncFromBackend();
  }

  public getCases(): FraudCase[] {
    return [...this.cases];
  }

  public async createCaseFromAlert(alertId: string): Promise<FraudCase | null> {
    const alert = this.alerts.find((a) => a.id === alertId);
    if (!alert) return null;
    const tx = this.getTransactionById(alert.transactionId);
    const created = await apiClient.createCase({
      title: `SIU Dossier: Suspicious ${tx?.type || 'Transaction'} (${tx?.senderId || alert.transactionId})`,
      priority: alert.severity === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
      transaction_id: alert.transactionId,
      customer_id: tx?.senderId || 'UNKNOWN',
      alert_id: alert.id,
      initial_note: `Escalated from alert ${alert.id} (risk ${alert.riskScore100}/100). ${alert.primaryReason}`,
    });
    await this.syncFromBackend();
    return created;
  }

  public async createCase(title: string, priority: CasePriority): Promise<FraudCase> {
    const latestTx = this.transactions[0];
    const created = await apiClient.createCase({
      title: title || 'Manual SIU Investigation',
      priority: priority || 'MEDIUM',
      transaction_id: latestTx?.id || 'MANUAL-REVIEW',
      customer_id: latestTx?.senderId || 'MANUAL-ACCOUNT',
      initial_note: `Manual case opened by ${this.currentUser.name} (${this.currentUser.role}).`,
    });
    await this.syncFromBackend();
    return created;
  }

  public async updateCaseStatus(
    caseId: string,
    status: CaseStatus,
    resolution?: CaseResolution,
    reason?: string
  ): Promise<void> {
    const mappedStatus: CaseStatus = status === 'PENDING_CUSTOMER' ? 'IN_PROGRESS' : status;
    await apiClient.updateCaseStatus(caseId, {
      status: mappedStatus,
      resolution,
      closure_reason: reason,
    });
    await this.syncFromBackend();
  }

  public async addCaseNote(caseId: string, content: string): Promise<void> {
    if (!content.trim()) return;
    await apiClient.addCaseNote(caseId, {
      author: this.currentUser.name,
      author_role: this.currentUser.role,
      content: content.trim(),
    });
    await this.syncFromBackend();
  }

  public getCustomers(): CustomerRiskProfile[] {
    return [...this.customers];
  }

  public getAuditLogs(): AuditLogEntry[] {
    return [...this.auditLogs];
  }

  public getExternalAdapters(): ExternalAdapterStatus[] {
    return [...this.externalAdapters];
  }

  public async pingAdapter(id: string): Promise<void> {
    await apiClient.pingAdapter(id);
    await this.syncFromBackend();
  }

  public getSystemHealth(currentTPS = 0): SystemHealthMetrics {
    return {
      ...this.backendHealth,
      throughputTPS: currentTPS,
    };
  }

  public getMetrics(): OperationalMetrics {
    const backend = this.operationalMetrics;
    const totalTransactions = backend?.totalTransactions ?? this.transactions.length;
    const legitimateCount = backend?.approvedCount ?? 0;
    const flaggedCount = backend?.flaggedCount ?? 0;
    const blockedCount = backend?.blockedCount ?? 0;
    const totalVolumeUSD = this.transactions.reduce((acc, t) => acc + t.amount, 0);
    const flaggedVolumeUSD = this.transactions
      .filter((t) => t.decision === 'FLAGGED')
      .reduce((acc, t) => acc + t.amount, 0);
    const blockedVolumeUSD = backend?.preventedLossAmount ?? 0;
    const avgRiskScore =
      this.transactions.length > 0
        ? Number(
            (
              this.transactions.reduce((acc, t) => acc + t.ensembleScore, 0) /
              this.transactions.length
            ).toFixed(4)
          )
        : 0;

    const closedConfirmed = this.cases.filter(
      (c) => c.status === 'CLOSED' && c.resolution === 'CONFIRMED_FRAUD'
    );
    const confirmedFraudValueUSD = closedConfirmed.reduce(
      (sum, c) => sum + c.totalExposedAmountUSD,
      0
    );

    return {
      totalTransactions,
      legitimateCount,
      fraudulentCount: flaggedCount + blockedCount,
      flaggedCount,
      blockedCount,
      totalVolumeUSD,
      blockedVolumeUSD,
      flaggedVolumeUSD,
      confirmedFraudValueUSD,
      confirmedFraudCasesCount: closedConfirmed.length,
      avgRiskScore,
      fraudRatePercent: backend?.fraudRate ?? 0,
      currentProcessingLatencyMs: backend?.avgLatencyMs ?? 0,
      lastUpdated: new Date().toISOString(),
    };
  }

  public getLatencyTelemetry(currentTPS = 0): LatencyTelemetry {
    const bl = this.backendLatency;
    const avgLatencyMs = this.operationalMetrics?.avgLatencyMs ?? 0;
    const recent = this.transactions.slice(0, 20).reverse();

    const maxRecorded =
      this.transactions.length > 0
        ? Math.max(...this.transactions.map((t) => t.latencyMs.totalProcessing))
        : 0;

    return {
      sampleCount: bl?.sampleSize ?? 0,
      avgLatencyMs,
      medianLatencyMs: bl?.p50LatencyMs ?? 0,
      p95LatencyMs: bl?.p95LatencyMs ?? 0,
      p99LatencyMs: bl?.p99LatencyMs ?? 0,
      maxLatencyMs: Number(maxRecorded.toFixed(3)),
      currentTPS,
      peakTPS: currentTPS,
      breakdown: {
        featureExtractionAvg: bl?.stages.featureExtractionMs ?? 0,
        modelInferenceAvg: bl?.stages.modelInferenceMs ?? 0,
        explainabilityAvg: bl?.stages.explainabilityMs ?? 0,
        rulesEngineAvg: bl?.stages.decisionRulesMs ?? 0,
        dbWriteAvg: bl?.stages.dbPersistenceMs ?? 0,
      },
      recentHistory: recent.map((t) => ({
        timestamp: t.timestamp.substring(11, 19),
        latencyMs: t.latencyMs.totalProcessing,
        tps: currentTPS,
      })),
    };
  }

  public async clearAllData(): Promise<void> {
    await apiClient.clearTransactions();
    await this.syncFromBackend();
  }
}
