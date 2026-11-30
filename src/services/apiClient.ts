import {
  AuditLogEntry,
  BackendEvaluationData,
  CasePriority,
  CaseResolution,
  CaseStatus,
  CustomerRiskProfile,
  FraudAlert,
  FraudCase,
  Transaction,
  TransactionType,
  UserProfile,
} from '../types';
import { RawTransactionInput } from './mlEngine';

export class ApiError extends Error {
  public readonly status: number;
  public readonly detail: string;
  public readonly isServiceUnavailable: boolean;
  public readonly isNetworkError: boolean;

  constructor(message: string, status: number, detail: string, isNetworkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    this.isServiceUnavailable = status === 503;
    this.isNetworkError = isNetworkError;
  }
}

export interface ApiHealthResponse {
  status: string;
  engine: string;
  service: string;
  version: string;
  model_status: string;
  model_version: string;
  feature_scope?: string;
  detail?: string;
}

export interface BackendSystemHealth {
  status: string;
  uptime_seconds: number;
  database: string;
  kafka_broker: string;
  model_status: string;
  model_version: string;
  feature_scope: string;
  total_transactions_ingested: number;
  dead_letter_queue_count: number;
}

export interface BackendOperationalMetrics {
  totalTransactions: number;
  approvedCount: number;
  flaggedCount: number;
  blockedCount: number;
  flaggedVolume: number;
  preventedLossAmount: number;
  fraudRate: number;
  avgLatencyMs: number;
  pendingAlertsCount: number;
  openCasesCount: number;
}

export interface BackendLatencyTelemetry {
  sampleSize: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  stages: {
    featureExtractionMs: number;
    modelInferenceMs: number;
    explainabilityMs: number;
    decisionRulesMs: number;
    dbPersistenceMs: number;
  };
}

export interface BackendScoringConfig {
  gbdtWeight: number;
  iforestWeight: number;
  flagThreshold: number;
  blockThreshold: number;
  featureScope: string;
  modelVersion: string;
}

export interface BackendAdapterItem {
  id: string;
  name: string;
  type: string;
  status: 'CONNECTED' | 'CONFIGURED' | 'NOT_CONFIGURED' | 'DISCONNECTED' | 'ERROR';
  endpoint: string;
  lastPing: string;
  latencyMs: number;
}

export interface PredictionApiResponse {
  transaction_id: string;
  idempotency_key?: string;
  is_duplicate: boolean;
  ml_decision: string;
  decision: string;
  risk_level: string;
  rule_override: boolean;
  fraud_probability: number;
  anomaly_score: number;
  random_forest_baseline_score: number;
  ensemble_score: number;
  risk_score_100: number;
  rationale: string;
  triggered_rules: string[];
  feature_contributions: {
    feature: string;
    label: string;
    value: any;
    raw_value?: number;
    impact: string;
    score_contribution: number;
    z_score?: number;
    method?: string;
  }[];
  explainability_method: string;
  post_settlement_audit: Record<string, number>;
  latency_ms: Record<string, number>;
  model_version: string;
  feature_scope: string;
  data_source: string;
  is_simulated_demo: boolean;
  timestamp: string;
}

export interface BatchPredictionApiResponse {
  processed_count: number;
  duplicates_detected: number;
  flagged_count: number;
  blocked_count: number;
  results: PredictionApiResponse[];
  batch_latency_ms: number;
}

function mapTransactionFromBackend(row: any): Transaction {
  const lat = row.latency_ms || {};
  const fe = Number(lat.feature_extraction ?? 0);
  const inf = Number(lat.model_inference ?? 0);
  const exp = Number(lat.explainability ?? 0);
  const rules = Number(lat.decision_rules ?? 0);
  const db = Number(lat.db_persistence ?? 0);
  const tot = Number(lat.total_processing ?? fe + inf + exp + rules + db);

  return {
    id: String(row.id),
    senderId: String(row.nameOrig || 'UNKNOWN'),
    receiverId: String(row.nameDest || 'UNKNOWN'),
    amount: Number(row.amount || 0),
    currency: String(row.currency || 'USD'),
    type: String(row.type || 'PAYMENT') as TransactionType,
    timestamp: String(row.timestamp || new Date().toISOString()),
    unixTime: row.timestamp ? Date.parse(row.timestamp) : Date.now(),
    step: Number(row.step ?? 1),
    isSimulatedDemo: Boolean(row.is_simulated_demo),
    dataSource: String(row.data_source || 'API'),
    idempotencyKey: row.idempotency_key || undefined,
    modelVersion: row.model_version || undefined,
    featureScope: row.feature_scope || 'pre_auth',
    explainabilityMethod: 'LOCAL_ABLATION_AND_ZSCORE',
    oldBalanceOrig: Number(row.oldbalanceOrg ?? 0),
    newBalanceOrig: row.newbalanceOrig ?? null,
    oldBalanceDest: Number(row.oldbalanceDest ?? 0),
    newBalanceDest: row.newbalanceDest ?? null,
    postSettlementAudit: row.post_settlement_audit || {},
    deviceId: row.deviceId ?? null,
    ipAddress: row.ipAddress ?? null,
    location: row.location ?? null,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    triggeredRules: Array.isArray(row.triggered_rules) ? row.triggered_rules : [],
    ruleOverride: Boolean(row.rule_override),
    mlDecision: (row.ml_decision || row.decision || 'APPROVED') as Transaction['decision'],
    isolationForestScore: Number(row.isolation_forest_score ?? 0),
    gradientBoostingScore: Number(row.gradient_boosting_score ?? 0),
    randomForestBaselineScore: Number(row.random_forest_baseline_score ?? 0),
    ensembleScore: Number(row.ensemble_score ?? 0),
    riskScore100: Number(row.risk_score_100 ?? 0),
    riskLevel: (row.risk_level || 'LOW') as Transaction['riskLevel'],
    decision: (row.decision || 'APPROVED') as Transaction['decision'],
    decisionReason: String(row.rationale || ''),
    featureContributions: Array.isArray(row.feature_contributions)
      ? row.feature_contributions.map((fc: any) => ({
          feature: String(fc.feature),
          label: String(fc.label || fc.feature),
          value: fc.value,
          rawValue: fc.raw_value !== undefined ? Number(fc.raw_value) : undefined,
          impact: String(fc.impact || 'NEUTRAL'),
          scoreContribution: Number(fc.score_contribution ?? 0),
          zScore: fc.z_score !== undefined ? Number(fc.z_score) : undefined,
          method: fc.method || 'LOCAL_ABLATION_AND_ZSCORE',
        }))
      : [],
    latencyMs: {
      featureExtraction: fe,
      modelInference: inf,
      explainability: exp,
      isolationForestInference: inf / 2,
      gradientBoostingInference: inf / 2,
      decisionRules: rules,
      dbPersistence: db,
      totalProcessing: tot,
    },
  };
}

export function mapPredictionToTransaction(
  pred: PredictionApiResponse,
  input: RawTransactionInput
): Transaction {
  const lat = pred.latency_ms || {};
  const fe = Number(lat.feature_extraction ?? 0);
  const inf = Number(lat.model_inference ?? 0);
  const exp = Number(lat.explainability ?? 0);
  const rules = Number(lat.decision_rules ?? 0);
  const db = Number(lat.db_persistence ?? 0);
  const tot = Number(lat.total_processing ?? fe + inf + exp + rules + db);

  return {
    id: pred.transaction_id,
    senderId: input.senderId || 'UNKNOWN',
    receiverId: input.receiverId || 'UNKNOWN',
    amount: input.amount,
    currency: input.currency || 'USD',
    type: input.type,
    timestamp: pred.timestamp,
    unixTime: Date.parse(pred.timestamp) || Date.now(),
    step: input.step ?? 1,
    isSimulatedDemo: pred.is_simulated_demo,
    dataSource: pred.data_source || input.dataSource || 'API',
    idempotencyKey: pred.idempotency_key || input.idempotencyKey,
    isDuplicate: pred.is_duplicate,
    modelVersion: pred.model_version,
    featureScope: pred.feature_scope,
    explainabilityMethod: pred.explainability_method,
    oldBalanceOrig: input.oldBalanceOrig,
    newBalanceOrig: input.newBalanceOrig ?? null,
    oldBalanceDest: input.oldBalanceDest,
    newBalanceDest: input.newBalanceDest ?? null,
    postSettlementAudit: pred.post_settlement_audit || {},
    deviceId: input.deviceId ?? null,
    ipAddress: input.ipAddress ?? null,
    location: input.location ?? null,
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    triggeredRules: pred.triggered_rules || [],
    ruleOverride: pred.rule_override,
    mlDecision: pred.ml_decision as Transaction['decision'],
    isolationForestScore: pred.anomaly_score,
    gradientBoostingScore: pred.fraud_probability,
    randomForestBaselineScore: pred.random_forest_baseline_score,
    ensembleScore: pred.ensemble_score,
    riskScore100: pred.risk_score_100,
    riskLevel: pred.risk_level as Transaction['riskLevel'],
    decision: pred.decision as Transaction['decision'],
    decisionReason: pred.rationale,
    featureContributions: (pred.feature_contributions || []).map((fc) => ({
      feature: fc.feature,
      label: fc.label,
      value: fc.value,
      rawValue: fc.raw_value,
      impact: fc.impact,
      scoreContribution: fc.score_contribution,
      zScore: fc.z_score,
      method: fc.method || pred.explainability_method,
    })),
    latencyMs: {
      featureExtraction: fe,
      modelInference: inf,
      explainability: exp,
      isolationForestInference: inf / 2,
      gradientBoostingInference: inf / 2,
      decisionRules: rules,
      dbPersistence: db,
      totalProcessing: tot,
    },
  };
}

function buildPayload(input: RawTransactionInput): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    step: Math.max(0, Math.floor(input.step ?? 1)),
    type: input.type,
    amount: input.amount,
    nameOrig: input.senderId || undefined,
    oldbalanceOrg: input.oldBalanceOrig,
    nameDest: input.receiverId || undefined,
    oldbalanceDest: input.oldBalanceDest,
    data_source: input.dataSource || (input.isSimulatedDemo ? 'SIMULATED_REPLAY' : 'API'),
    is_simulated_demo: Boolean(input.isSimulatedDemo),
  };

  if (input.newBalanceOrig !== undefined && input.newBalanceOrig !== null && !Number.isNaN(input.newBalanceOrig)) {
    payload.newbalanceOrig = input.newBalanceOrig;
  }
  if (input.newBalanceDest !== undefined && input.newBalanceDest !== null && !Number.isNaN(input.newBalanceDest)) {
    payload.newbalanceDest = input.newBalanceDest;
  }
  if (input.idempotencyKey) {
    payload.idempotency_key = input.idempotencyKey;
  }
  if (input.deviceId) payload.deviceId = input.deviceId;
  if (input.ipAddress) payload.ipAddress = input.ipAddress;
  if (input.location) payload.location = input.location;
  if (input.latitude !== undefined && input.latitude !== null) payload.latitude = input.latitude;
  if (input.longitude !== undefined && input.longitude !== null) payload.longitude = input.longitude;

  return payload;
}

class BackendApiClient {
  private baseUrl = '';
  private authToken: string | null = null;

  public setBaseUrl(url: string) {
    const cleaned = (url || '').trim().replace(/\/+$/, '');
    // Default local Vite/Vercel deployment should use same-origin /api routes
    if (!cleaned || cleaned === 'http://localhost:8000' || cleaned === 'http://127.0.0.1:8000') {
      this.baseUrl = '';
    } else {
      this.baseUrl = cleaned;
    }
  }

  public setAuthToken(token: string | null) {
    this.authToken = token;
  }

  private resolvePath(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }

    let response: Response;
    try {
      response = await fetch(this.resolvePath(path), {
        ...init,
        headers,
      });
    } catch (err: any) {
      throw new ApiError(
        `Unable to reach FraudGuard FastAPI backend (${err?.message || 'network error'}).`,
        0,
        err?.message || 'Network error',
        true
      );
    }

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const body = isJson ? await response.json().catch(() => null) : await response.text().catch(() => '');

    if (!response.ok) {
      const detail =
        (body && typeof body === 'object' && 'detail' in body ? String((body as any).detail) : '') ||
        (typeof body === 'string' && body) ||
        `HTTP ${response.status} ${response.statusText}`;
      throw new ApiError(detail, response.status, detail, false);
    }

    return body as T;
  }

  public async checkHealth(): Promise<ApiHealthResponse> {
    return this.request<ApiHealthResponse>('/api/health');
  }

  public async getSystemHealth(): Promise<BackendSystemHealth> {
    return this.request<BackendSystemHealth>('/api/system/health');
  }

  public async predictTransaction(input: RawTransactionInput): Promise<Transaction> {
    const payload = buildPayload(input);
    const pred = await this.request<PredictionApiResponse>('/api/predict', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return mapPredictionToTransaction(pred, input);
  }

  public async predictBatch(inputs: RawTransactionInput[]): Promise<{
    transactions: Transaction[];
    duplicatesDetected: number;
    batchLatencyMs: number;
  }> {
    const transactionsPayload = inputs.map(buildPayload);
    const resp = await this.request<BatchPredictionApiResponse>('/api/transactions/batch', {
      method: 'POST',
      body: JSON.stringify({ transactions: transactionsPayload }),
    });
    const transactions = resp.results.map((res, idx) =>
      mapPredictionToTransaction(res, inputs[idx] || inputs[0])
    );
    return {
      transactions,
      duplicatesDetected: resp.duplicates_detected,
      batchLatencyMs: resp.batch_latency_ms,
    };
  }

  public async getTransactions(limit = 200): Promise<{ total: number; items: Transaction[] }> {
    const resp = await this.request<{ total: number; items: any[] }>(`/api/transactions?limit=${limit}`);
    return {
      total: resp.total,
      items: (resp.items || []).map(mapTransactionFromBackend),
    };
  }

  public async clearTransactions(): Promise<void> {
    await this.request('/api/transactions', { method: 'DELETE' });
  }

  public async getAlerts(txById?: Map<string, Transaction>): Promise<FraudAlert[]> {
    const rows = await this.request<any[]>('/api/alerts');
    return (rows || []).map((r) => ({
      id: r.id,
      transactionId: r.transaction_id,
      amount: Number(r.amount || 0),
      currency: r.currency || 'USD',
      timestamp: r.created_at || new Date().toISOString(),
      riskScore: Number(r.risk_score || 0),
      riskScore100: Number(r.risk_score_100 || 0),
      severity: r.severity,
      status: r.status,
      primaryReason: r.primary_reason || '',
      triggeredRules: [],
      modelResponsible: r.model_responsible || 'Dual ML Ensemble',
      suggestedAction: r.suggested_action,
      assignedAnalyst: r.assigned_analyst,
      resolvedAt: r.resolved_at || undefined,
      resolutionNotes: r.resolution_notes || undefined,
      caseId: r.case_id || undefined,
      transaction: txById?.get(r.transaction_id),
    }));
  }

  public async updateAlert(
    alertId: string,
    payload: { status: string; assigned_analyst?: string; resolution_notes?: string }
  ): Promise<void> {
    await this.request(`/api/alerts/${encodeURIComponent(alertId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async getCases(): Promise<FraudCase[]> {
    const rows = await this.request<any[]>('/api/cases');
    return (rows || []).map((c) => ({
      id: c.id,
      title: c.title,
      alertId: c.alert_id || undefined,
      transactionId: c.transaction_id,
      customerId: c.customer_id,
      status: c.status,
      priority: c.priority,
      assignedTo: c.assigned_to,
      assignedRole: c.assigned_role,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      closedAt: c.closed_at || undefined,
      resolution: c.resolution || undefined,
      closureReason: c.closure_reason || undefined,
      totalExposedAmountUSD: Number(c.total_exposed_amount_usd || 0),
      linkedTransactionIds: [c.transaction_id],
      notes: (c.notes || []).map((n: any) => ({
        id: n.id,
        author: n.author,
        authorRole: n.author_role,
        timestamp: n.timestamp,
        content: n.content,
      })),
      evidence: (c.evidence || []).map((e: any) => ({
        id: e.id,
        type: e.type,
        description: e.description,
        confidence: Number(e.confidence || 0),
        addedAt: e.added_at,
      })),
    }));
  }

  public async createCase(payload: {
    title: string;
    priority: CasePriority;
    transaction_id: string;
    customer_id: string;
    alert_id?: string;
    initial_note?: string;
  }): Promise<FraudCase> {
    const c = await this.request<any>('/api/cases', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return {
      id: c.id,
      title: c.title,
      alertId: c.alert_id || undefined,
      transactionId: c.transaction_id,
      customerId: c.customer_id,
      status: c.status,
      priority: c.priority,
      assignedTo: c.assigned_to,
      assignedRole: c.assigned_role,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      totalExposedAmountUSD: Number(c.total_exposed_amount_usd || 0),
      linkedTransactionIds: [c.transaction_id],
      notes: c.notes || [],
      evidence: c.evidence || [],
    };
  }

  public async updateCaseStatus(
    caseId: string,
    payload: { status: CaseStatus; resolution?: CaseResolution; closure_reason?: string }
  ): Promise<void> {
    await this.request(`/api/cases/${encodeURIComponent(caseId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async addCaseNote(
    caseId: string,
    payload: { author: string; author_role: string; content: string }
  ): Promise<void> {
    await this.request(`/api/cases/${encodeURIComponent(caseId)}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getCustomers(): Promise<CustomerRiskProfile[]> {
    const rows = await this.request<any[]>('/api/customers');
    return (rows || []).map((c) => ({
      id: c.id,
      pseudonymLabel: c.pseudonym_label || `Account #${String(c.id).slice(-6)}`,
      riskTier: c.risk_tier,
      riskScore: Number(c.risk_score || 0),
      firstSeen: c.first_seen,
      lastActive: c.last_active,
      totalTransactions: Number(c.total_transactions || 0),
      totalVolumeUSD: Number(c.total_volume_usd || 0),
      avgTransactionAmount: Number(c.avg_transaction_amount || 0),
      flaggedTransactionsCount: Number(c.flagged_transactions_count || 0),
      blockedTransactionsCount: Number(c.blocked_transactions_count || 0),
      primaryChannel: c.primary_channel || 'PAYMENT',
      frequentBeneficiaries: [],
      knownDevices: c.known_devices || [],
      knownIpAddresses: c.known_ip_addresses || [],
      knownLocations: c.known_locations || [],
      rollingVelocity: {
        txCount1m: Number(c.tx_count_1m || 0),
        txCount1h: Number(c.tx_count_1h || 0),
        txCount24h: Number(c.tx_count_24h || 0),
        volume1h: Number(c.volume_1h || 0),
        volume24h: Number(c.volume_24h || 0),
      },
      notes: c.notes || undefined,
    }));
  }

  public async getAuditLogs(): Promise<AuditLogEntry[]> {
    const rows = await this.request<any[]>('/api/audit-logs');
    return (rows || []).map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actor: r.actor,
      actorRole: r.actor_role,
      action: r.action,
      category: r.category,
      targetId: r.target_id,
      details: r.details,
      ipAddress: r.ip_address || 'server',
    }));
  }

  public async getOperationalMetrics(): Promise<BackendOperationalMetrics> {
    return this.request<BackendOperationalMetrics>('/api/metrics/operational');
  }

  public async getLatencyTelemetry(): Promise<BackendLatencyTelemetry> {
    return this.request<BackendLatencyTelemetry>('/api/telemetry/latency');
  }

  public async getModelEvaluation(): Promise<BackendEvaluationData> {
    return this.request<BackendEvaluationData>('/api/models/evaluation');
  }

  public async getScoringConfig(): Promise<BackendScoringConfig> {
    return this.request<BackendScoringConfig>('/api/config');
  }

  public async updateScoringConfig(payload: {
    gbdt_weight: number;
    iforest_weight: number;
    flag_threshold: number;
    block_threshold: number;
  }): Promise<BackendScoringConfig> {
    return this.request<BackendScoringConfig>('/api/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  public async getAdapters(): Promise<BackendAdapterItem[]> {
    return this.request<BackendAdapterItem[]>('/api/adapters');
  }

  public async pingAdapter(adapterId: string): Promise<BackendAdapterItem> {
    return this.request<BackendAdapterItem>(`/api/adapters/${encodeURIComponent(adapterId)}/ping`, {
      method: 'POST',
    });
  }

  public async listUsers(): Promise<UserProfile[]> {
    return this.request<UserProfile[]>('/api/auth/users');
  }

  public async login(email: string, password: string): Promise<{ access_token: string; user: UserProfile }> {
    return this.request<{ access_token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  }
}

export const apiClient = new BackendApiClient();
