export type TransactionType = 'PAYMENT' | 'TRANSFER' | 'CASH_OUT' | 'DEBIT' | 'CASH_IN';

export type DecisionState = 'APPROVED' | 'FLAGGED' | 'BLOCKED';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type AlertSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type AlertStatus = 'PENDING' | 'ACKNOWLEDGED' | 'UNDER_REVIEW' | 'ESCALATED' | 'RESOLVED' | 'FALSE_POSITIVE';

export type UserRole = 'ADMIN' | 'FRAUD_ANALYST' | 'INVESTIGATOR' | 'READ_ONLY';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar?: string;
  department: string;
}

export type CaseStatus = 'OPEN' | 'IN_PROGRESS' | 'PENDING_CUSTOMER' | 'CLOSED' | 'ESCALATED_LEGAL';

export type CasePriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type CaseResolution = 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE_LEGITIMATE' | 'INCONCLUSIVE';

export interface InvestigationNote {
  id: string;
  author: string;
  authorRole: UserRole | string;
  timestamp: string;
  content: string;
}

export interface CaseEvidence {
  id: string;
  type: 'IP_GEO_MISMATCH' | 'VELOCITY_SPIKE' | 'DEVICE_FINGERPRINT' | 'BALANCE_DRAIN' | 'EXTERNAL_REPORT' | string;
  description: string;
  confidence: number;
  addedAt: string;
}

export interface FraudCase {
  id: string;
  title: string;
  alertId?: string;
  transactionId: string;
  customerId: string;
  status: CaseStatus;
  priority: CasePriority;
  assignedTo: string;
  assignedRole: UserRole | string;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  resolution?: CaseResolution;
  closureReason?: string;
  notes: InvestigationNote[];
  evidence: CaseEvidence[];
  linkedTransactionIds: string[];
  totalExposedAmountUSD: number;
}

export interface CustomerRiskProfile {
  id: string;
  pseudonymLabel: string;
  riskTier: RiskLevel;
  riskScore: number; // 0 - 100
  firstSeen: string;
  lastActive: string;
  totalTransactions: number;
  totalVolumeUSD: number;
  avgTransactionAmount: number;
  flaggedTransactionsCount: number;
  blockedTransactionsCount: number;
  primaryChannel: TransactionType | string;
  frequentBeneficiaries: { id: string; count: number; totalAmount: number }[];
  knownDevices: string[];
  knownIpAddresses: string[];
  knownLocations: string[];
  rollingVelocity: {
    txCount1m: number;
    txCount1h: number;
    txCount24h: number;
    volume1h: number;
    volume24h: number;
  };
  notes?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  actorRole: UserRole | string;
  action: string;
  category: 'TRANSACTION' | 'ALERT' | 'CASE' | 'MODEL' | 'CONFIG' | 'AUTH' | 'INTEGRATION' | string;
  targetId: string;
  details: string;
  ipAddress: string;
}

export interface FeatureContribution {
  feature: string;
  label: string;
  value: number | string;
  rawValue?: number;
  impact: 'INCREASES_RISK' | 'DECREASES_RISK' | 'NEUTRAL' | 'HIGH_FRAUD' | 'MODERATE_FRAUD' | 'LEGITIMATE' | string;
  scoreContribution: number;
  zScore?: number;
  method?: string;
}

export interface Transaction {
  id: string;
  senderId: string;
  receiverId: string;
  amount: number;
  currency: string;
  type: TransactionType;
  timestamp: string;
  unixTime: number;
  step: number;

  // Provenance & Honesty Metadata
  isSimulatedDemo: boolean;
  dataSource: string; // API | BATCH | KAFKA | SIMULATED_REPLAY | MANUAL_INJECTION
  idempotencyKey?: string;
  isDuplicate?: boolean;
  modelVersion?: string;
  featureScope?: string;
  explainabilityMethod?: string;

  // Balances (newBalance* are optional post-settlement fields; excluded from pre-auth ML)
  oldBalanceOrig: number;
  newBalanceOrig?: number | null;
  oldBalanceDest: number;
  newBalanceDest?: number | null;
  postSettlementAudit?: Record<string, number>;

  // Optional Device & Behavioral Context (never fabricated)
  deviceId?: string | null;
  ipAddress?: string | null;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;

  // Triggered Policy Guardrails (separate from ML probability)
  triggeredRules: string[];
  ruleOverride?: boolean;
  mlDecision?: DecisionState;

  // Trained ML Scoring Outputs
  isolationForestScore: number;
  gradientBoostingScore: number;
  randomForestBaselineScore?: number;
  ensembleScore: number;
  riskScore100: number;
  riskLevel: RiskLevel;
  decision: DecisionState;

  // Explainability & Diagnostics
  decisionReason: string;
  featureContributions: FeatureContribution[];

  // Measured Monotonic Stage Latencies in ms
  latencyMs: {
    featureExtraction: number;
    modelInference: number;
    explainability: number;
    isolationForestInference?: number;
    gradientBoostingInference?: number;
    decisionRules: number;
    dbPersistence: number;
    totalProcessing: number;
  };
}

export interface FraudAlert {
  id: string;
  transactionId: string;
  amount: number;
  currency: string;
  timestamp: string;
  riskScore: number;
  riskScore100: number;
  severity: AlertSeverity;
  status: AlertStatus;
  primaryReason: string;
  triggeredRules: string[];
  modelResponsible: string;
  suggestedAction?: string;
  assignedAnalyst?: string;
  resolvedAt?: string;
  resolutionNotes?: string;
  caseId?: string;
  transaction?: Transaction;
}

export interface OperationalMetrics {
  totalTransactions: number;
  legitimateCount: number;
  fraudulentCount: number;
  flaggedCount: number;
  blockedCount: number;
  totalVolumeUSD: number;
  blockedVolumeUSD: number;
  flaggedVolumeUSD: number;
  confirmedFraudValueUSD: number;
  confirmedFraudCasesCount: number;
  avgRiskScore: number;
  fraudRatePercent: number;
  currentProcessingLatencyMs: number;
  lastUpdated: string;
}

export interface LatencyTelemetry {
  sampleCount: number;
  avgLatencyMs: number;
  medianLatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  maxLatencyMs: number;
  currentTPS: number;
  peakTPS: number;
  breakdown: {
    featureExtractionAvg: number;
    modelInferenceAvg: number;
    explainabilityAvg: number;
    rulesEngineAvg: number;
    dbWriteAvg: number;
  };
  recentHistory: {
    timestamp: string;
    latencyMs: number;
    tps: number;
  }[];
}

export interface ModelMetricSnapshot {
  threshold: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  false_positive_rate: number;
  roc_auc: number;
  pr_auc: number;
  confusion_matrix: {
    tn: number;
    fp: number;
    fn: number;
    tp: number;
  };
}

export interface BackendEvaluationData {
  model_status: string;
  model_version: string;
  loaded_at?: string;
  active_ensemble_config: {
    gbdt_weight: number;
    iforest_weight: number;
    flag_threshold: number;
    block_threshold: number;
    feature_scope: string;
  };
  metadata: {
    model_version: string;
    trained_at: string;
    random_seed: number;
    feature_scope: string;
    feature_names: string[];
    dataset_name: string;
    dataset_note: string;
    is_synthetic_fallback: boolean;
    total_rows: number;
    split_strategy: string;
    split_counts: { train: number; validation: number; test: number };
    split_fraud_counts: { train: number; validation: number; test: number };
    step_ranges: {
      train: [number, number];
      validation: [number, number];
      test: [number, number];
    };
    ensemble_config: {
      gbdt_weight: number;
      iforest_weight: number;
      flag_threshold: number;
      block_threshold: number;
      validation_pr_f1_threshold: number;
    };
  };
  evaluation_report: {
    model_version: string;
    trained_at: string;
    feature_scope: string;
    dataset_name: string;
    dataset_note: string;
    is_synthetic_fallback: boolean;
    split_counts: { train: number; validation: number; test: number };
    split_fraud_counts: { train: number; validation: number; test: number };
    step_ranges: {
      train: [number, number];
      validation: [number, number];
      test: [number, number];
    };
    validation_threshold_selection: {
      method: string;
      selected_threshold: number;
      validation_f1_at_threshold: number;
      configured_flag_threshold: number;
      configured_block_threshold: number;
    };
    measured_batch_inference_ms_per_tx: number;
    models: {
      ensemble: ModelMetricSnapshot;
      ensemble_val_threshold?: ModelMetricSnapshot;
      gbdt: ModelMetricSnapshot;
      isolation_forest_calibrated: ModelMetricSnapshot;
      random_forest_baseline: ModelMetricSnapshot;
    };
    roc_curve: { x: number; y: number }[];
    pr_curve: { x: number; y: number }[];
    feature_importances: { feature: string; importance: number }[];
  };
}

export interface ExternalAdapterStatus {
  id: string;
  name: string;
  type: string;
  status: 'CONNECTED' | 'CONFIGURED' | 'NOT_CONFIGURED' | 'DISCONNECTED' | 'SANDBOX_MOCK' | 'ERROR';
  lastPing?: string;
  lastError?: string;
  endpoint?: string;
  configSummary: string;
  latencyMs?: number;
  isConfigured: boolean;
}

export interface SystemHealthMetrics {
  backendReachable: boolean;
  status: string;
  apiUptimeSeconds: number;
  kafkaBrokerStatus: string;
  databaseStatus: string;
  modelLoadingStatus: string;
  modelVersion: string;
  featureScope: string;
  queueDepth: number;
  dlqDeadLetterCount: number;
  errorRatePercent: number;
  throughputTPS: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
}

export interface NotificationSettings {
  enableInApp: boolean;
  enableBrowserPush: boolean;
  enableEmail: boolean;
  smtpServer: string;
  smtpPort: number;
  smtpRecipient: string;
  enableTelegram: boolean;
  telegramChatId: string;
  enableSms: boolean;
  smsRecipientPhone: string;
  alertCooldownMinutes: number;
  minSeverityForExternalPush: AlertSeverity;
}

export interface SystemConfig {
  gbdtWeight: number;
  iforestWeight: number;
  flagThreshold: number;
  blockThreshold: number;
  generationRatePerSec: number;
  streamingEngine: 'INTERNAL_WEBSOCKET' | 'KAFKA_LOCAL_BRIDGE';
  kafkaBrokerUrl: string;
  kafkaTopic: string;
  backendApiUrl: string;
  autoResolveLowAlerts: boolean;
  refreshIntervalMs: number;
  notifications: NotificationSettings;
  dataRetentionDays: number;
  enableSimulatedActionBlockedPayments: boolean;
}
