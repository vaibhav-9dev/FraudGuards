import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, ShieldAlert } from 'lucide-react';
import { Navbar } from './components/layout/Navbar';
import { NavTabId, Sidebar } from './components/layout/Sidebar';
import { InjectTransactionModal } from './components/modals/InjectTransactionModal';
import { TransactionDetailModal } from './components/modals/TransactionDetailModal';

import { AlertsPage } from './pages/AlertsPage';
import { AuditLogsPage } from './pages/AuditLogsPage';
import { CodeAndDocsPage } from './pages/CodeAndDocsPage';
import { CustomerRiskPage } from './pages/CustomerRiskPage';
import { DatasetHubPage } from './pages/DatasetHubPage';
import { InvestigationCentrePage } from './pages/InvestigationCentrePage';
import { LiveMonitoringPage } from './pages/LiveMonitoringPage';
import { MlAnalyticsPage } from './pages/MlAnalyticsPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/SettingsPage';
import { SystemHealthPage } from './pages/SystemHealthPage';
import { TransactionsPage } from './pages/TransactionsPage';

import { NotificationService, WebsiteAlertNotification } from './services/notificationService';
import { BackendConnectionStatus, StorageService } from './services/storage';
import { StreamSimulator, StreamStatus, WebSocketStatus } from './services/streamSimulator';
import {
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
} from './types';

export default function App() {
  const storage = StorageService.getInstance();
  const simulator = StreamSimulator.getInstance();

  const [activeTab, setActiveTab] = useState<NavTabId>('overview');
  const [streamStatus, setStreamStatus] = useState<StreamStatus>(simulator.getStatus());
  const [wsStatus, setWsStatus] = useState<WebSocketStatus>(simulator.getWebSocketStatus());
  const [streamError, setStreamError] = useState<string | null>(simulator.getLastError());
  const [currentTPS, setCurrentTPS] = useState<number>(0);

  const [backendStatus, setBackendStatus] = useState<BackendConnectionStatus>(
    () => storage.getBackendStatus().status
  );
  const [backendError, setBackendError] = useState<string | null>(
    () => storage.getBackendStatus().error
  );
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const [transactions, setTransactions] = useState<Transaction[]>(
    () => storage.getTransactions({ limit: 200 }).transactions
  );
  const [alerts, setAlerts] = useState<FraudAlert[]>(() => storage.getAlerts());
  const [cases, setCases] = useState<FraudCase[]>(() => storage.getCases());
  const [customers, setCustomers] = useState<CustomerRiskProfile[]>(() => storage.getCustomers());
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>(() => storage.getAuditLogs());
  const [metrics, setMetrics] = useState<OperationalMetrics>(() => storage.getMetrics());
  const [telemetry, setTelemetry] = useState<LatencyTelemetry>(() => storage.getLatencyTelemetry(0));
  const [config, setConfig] = useState<SystemConfig>(() => storage.getConfig());
  const [currentUser, setCurrentUser] = useState<UserProfile>(() => storage.getCurrentUser());
  const [users, setUsers] = useState<UserProfile[]>(() => storage.getUsers());
  const [health, setHealth] = useState<SystemHealthMetrics>(() => storage.getSystemHealth(0));
  const [adapters, setAdapters] = useState<ExternalAdapterStatus[]>(() => storage.getExternalAdapters());
  const [modelEvaluation, setModelEvaluation] = useState<BackendEvaluationData | null>(
    () => storage.getModelEvaluation()
  );

  // Modal states
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [isInjectModalOpen, setIsInjectModalOpen] = useState<boolean>(false);
  const [activeToasts, setActiveToasts] = useState<WebsiteAlertNotification[]>([]);

  const refreshState = () => {
    const tps = simulator.getCurrentTPS();
    const bStatus = storage.getBackendStatus();
    setBackendStatus(bStatus.status);
    setBackendError(bStatus.error);
    setTransactions(storage.getTransactions({ limit: 200 }).transactions);
    setAlerts(storage.getAlerts());
    setCases(storage.getCases());
    setCustomers(storage.getCustomers());
    setAuditLogs(storage.getAuditLogs());
    setMetrics(storage.getMetrics());
    setTelemetry(storage.getLatencyTelemetry(tps));
    setConfig(storage.getConfig());
    setUsers(storage.getUsers());
    setHealth(storage.getSystemHealth(tps));
    setAdapters(storage.getExternalAdapters());
    setModelEvaluation(storage.getModelEvaluation());
  };

  const syncWithBackend = async () => {
    setIsSyncing(true);
    try {
      await storage.syncFromBackend();
      refreshState();
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    syncWithBackend();

    const unsubscribeStorage = storage.subscribe(() => {
      refreshState();
    });

    const unsubscribeTx = simulator.subscribe(() => {
      refreshState();
      setCurrentTPS(simulator.getCurrentTPS());
    });

    const unsubscribeStatus = simulator.subscribeStatus((status) => {
      setStreamStatus(status);
      refreshState();
    });

    const unsubscribeWs = simulator.subscribeWebSocket((status) => {
      setWsStatus(status);
    });

    const unsubscribeErr = simulator.subscribeError((err) => {
      setStreamError(err);
    });

    const unsubscribeNotifications = NotificationService.getInstance().subscribe((notif) => {
      setActiveToasts((prev) => [notif, ...prev.slice(0, 2)]);
      setTimeout(() => {
        setActiveToasts((prev) => prev.filter((t) => t.id !== notif.id));
      }, 7000);
    });

    const tpsInterval = setInterval(() => {
      const tps = simulator.getCurrentTPS();
      setCurrentTPS(tps);
      setTelemetry(storage.getLatencyTelemetry(tps));
      setHealth(storage.getSystemHealth(tps));
    }, 1000);

    const backendPollInterval = setInterval(() => {
      storage.syncFromBackend().catch(() => {});
    }, 10000);

    return () => {
      unsubscribeStorage();
      unsubscribeTx();
      unsubscribeStatus();
      unsubscribeWs();
      unsubscribeErr();
      unsubscribeNotifications();
      clearInterval(tpsInterval);
      clearInterval(backendPollInterval);
    };
  }, []);

  const handleUpdateConfig = async (newConfig: Partial<SystemConfig>) => {
    const updated = await storage.updateConfig(newConfig);
    setConfig(updated);
    refreshState();
  };

  const handleUpdateAlertStatus = async (alertId: string, status: AlertStatus, notes?: string) => {
    await storage.updateAlertStatus(alertId, status, notes);
    refreshState();
  };

  const handleCreateCaseFromAlert = async (alertId: string) => {
    const newCase = await storage.createCaseFromAlert(alertId);
    refreshState();
    if (newCase) {
      setActiveTab('investigation-centre');
    }
  };

  const handleCreateManualCase = async (title: string, priority: CasePriority) => {
    await storage.createCase(title, priority);
    refreshState();
  };

  const handleUpdateCaseStatus = async (
    caseId: string,
    status: CaseStatus,
    resolution?: CaseResolution,
    reason?: string
  ) => {
    await storage.updateCaseStatus(caseId, status, resolution, reason);
    refreshState();
  };

  const handleAddCaseNote = async (caseId: string, note: string) => {
    await storage.addCaseNote(caseId, note);
    refreshState();
  };

  const handlePingAdapter = async (adapterId: string) => {
    await storage.pingAdapter(adapterId);
    refreshState();
  };

  const handleSwitchUser = (user: UserProfile) => {
    storage.setCurrentUser(user);
    setCurrentUser(user);
    refreshState();
  };

  const handleResetDatabase = async () => {
    await storage.clearAllData();
    refreshState();
  };

  const handleClearHistory = async () => {
    await storage.clearAllData();
    refreshState();
  };

  const handleSelectTransactionById = (txId: string) => {
    const tx = storage.getTransactionById(txId);
    if (tx) {
      setSelectedTransaction(tx);
    }
  };

  const pendingAlertsCount = alerts.filter((a) => a.status === 'PENDING').length;
  const openCasesCount = cases.filter((c) => c.status === 'OPEN' || c.status === 'IN_PROGRESS').length;

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 antialiased font-sans">
      <Navbar
        streamStatus={streamStatus}
        wsStatus={wsStatus}
        currentTPS={currentTPS}
        unreadAlerts={alerts.filter((a) => a.status === 'PENDING')}
        currentUser={currentUser}
        users={users}
        backendStatus={backendStatus}
        modelVersion={health.modelVersion}
        onSwitchUser={handleSwitchUser}
        onOpenAlerts={() => setActiveTab('alerts')}
        onSelectAlert={(alt) => {
          if (alt.transaction) {
            setSelectedTransaction(alt.transaction);
          } else {
            handleSelectTransactionById(alt.transactionId);
          }
        }}
        systemMode={config.streamingEngine === 'KAFKA_LOCAL_BRIDGE' ? 'KAFKA' : 'FASTAPI'}
        onCheckConnection={() => {
          simulator.verifyBackendConnection();
          syncWithBackend();
        }}
      />

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          pendingAlertsCount={pendingAlertsCount}
          openCasesCount={openCasesCount}
          backendStatus={backendStatus}
          modelVersion={modelEvaluation?.model_version || health.modelVersion}
        />

        <main className="flex-1 overflow-y-auto p-6 bg-slate-950/60">
          <div className="max-w-7xl mx-auto space-y-5">
            {(backendStatus === 'MODEL_UNAVAILABLE' || backendStatus === 'OFFLINE' || streamError) && (
              <div
                className={`p-3.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-mono ${
                  backendStatus === 'MODEL_UNAVAILABLE'
                    ? 'bg-rose-950/50 border-rose-500/50 text-rose-200'
                    : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {backendStatus === 'MODEL_UNAVAILABLE' ? (
                    <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-bold">
                      {backendStatus === 'MODEL_UNAVAILABLE'
                        ? 'ML Inference Service Degraded (HTTP 503) — Fail-Closed Active'
                        : backendStatus === 'OFFLINE'
                        ? 'FastAPI Backend Unreachable — No Client Fallback Used'
                        : 'Stream Error'}
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5">
                      {streamError ||
                        backendError ||
                        'Start FastAPI (`uvicorn backend.main:app --port 8000`) with trained model artifacts in backend/models/.'}
                    </div>
                  </div>
                </div>
                <button
                  onClick={syncWithBackend}
                  disabled={isSyncing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 shrink-0 self-start sm:self-auto"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>Retry Backend Sync</span>
                </button>
              </div>
            )}

            {activeTab === 'overview' && (
              <OverviewPage
                metrics={metrics}
                telemetry={telemetry}
                config={config}
                modelEvaluation={modelEvaluation}
                recentTransactions={transactions}
                onSelectTransaction={setSelectedTransaction}
                onOpenInjectModal={() => setIsInjectModalOpen(true)}
                onNavigateToLive={() => setActiveTab('live-monitoring')}
                onNavigateToCases={() => setActiveTab('investigation-centre')}
                onNavigateToDatasetHub={() => setActiveTab('dataset-hub')}
              />
            )}

            {activeTab === 'live-monitoring' && (
              <LiveMonitoringPage
                streamStatus={streamStatus}
                wsStatus={wsStatus}
                currentTPS={currentTPS}
                transactions={transactions}
                config={config}
                backendStatus={backendStatus}
                onUpdateConfig={handleUpdateConfig}
                onSelectTransaction={setSelectedTransaction}
                onOpenInjectModal={() => setIsInjectModalOpen(true)}
                onClearHistory={handleClearHistory}
                onVerifyBackend={() => simulator.verifyBackendConnection()}
                onNavigateToDatasetHub={() => setActiveTab('dataset-hub')}
              />
            )}

            {activeTab === 'transactions' && (
              <TransactionsPage
                transactions={transactions}
                onSelectTransaction={setSelectedTransaction}
              />
            )}

            {activeTab === 'alerts' && (
              <AlertsPage
                alerts={alerts}
                onUpdateAlertStatus={handleUpdateAlertStatus}
                onSelectTransaction={(tx) => {
                  if (tx) setSelectedTransaction(tx);
                }}
                onSelectTransactionId={handleSelectTransactionById}
                onCreateCaseFromAlert={handleCreateCaseFromAlert}
              />
            )}

            {activeTab === 'customer-risk' && (
              <CustomerRiskPage
                customers={customers}
                transactions={transactions}
                onSelectTransaction={setSelectedTransaction}
              />
            )}

            {activeTab === 'investigation-centre' && (
              <InvestigationCentrePage
                cases={cases}
                currentUser={currentUser}
                streamStatus={streamStatus}
                onStartStream={() => {
                  simulator.start();
                  refreshState();
                }}
                onNavigateToLive={() => setActiveTab('live-monitoring')}
                onCreateCase={handleCreateManualCase}
                onUpdateStatus={handleUpdateCaseStatus}
                onAddNote={handleAddCaseNote}
                onSelectTransactionId={handleSelectTransactionById}
              />
            )}

            {(activeTab === 'dataset-hub' || activeTab === 'paysim-dataset') && (
              <DatasetHubPage onNavigateToLive={() => setActiveTab('live-monitoring')} />
            )}

            {activeTab === 'ml-analytics' && (
              <MlAnalyticsPage
                evaluation={modelEvaluation}
                backendStatus={backendStatus}
                onRefresh={syncWithBackend}
              />
            )}

            {activeTab === 'system-health' && (
              <SystemHealthPage
                health={health}
                adapters={adapters}
                latency={telemetry}
                onPingAdapter={handlePingAdapter}
              />
            )}

            {activeTab === 'audit-logs' && <AuditLogsPage logs={auditLogs} />}

            {activeTab === 'settings' && (
              <SettingsPage
                config={config}
                onUpdateConfig={handleUpdateConfig}
                onResetDatabase={handleResetDatabase}
              />
            )}

            {activeTab === 'code-docs' && <CodeAndDocsPage />}
          </div>
        </main>
      </div>

      <TransactionDetailModal
        transaction={selectedTransaction}
        onClose={() => setSelectedTransaction(null)}
        onCreateCaseFromTx={(txId) => {
          const matchingAlert = alerts.find((a) => a.transactionId === txId);
          if (matchingAlert) {
            handleCreateCaseFromAlert(matchingAlert.id);
          } else {
            handleCreateManualCase(`Investigation for Tx ${txId}`, 'HIGH');
            setActiveTab('investigation-centre');
          }
          setSelectedTransaction(null);
        }}
        onNavigateToCustomer={() => {
          setActiveTab('customer-risk');
          setSelectedTransaction(null);
        }}
      />

      <InjectTransactionModal
        isOpen={isInjectModalOpen}
        onClose={() => setIsInjectModalOpen(false)}
        onInjected={(tx) => {
          refreshState();
          setSelectedTransaction(tx);
        }}
      />

      {activeToasts.length > 0 && (
        <div className="fixed top-20 right-6 z-50 flex flex-col gap-2.5 max-w-sm pointer-events-auto select-none">
          {activeToasts.map((toast) => (
            <div
              key={toast.id}
              className={`p-3.5 rounded-lg border shadow-2xl backdrop-blur-md flex flex-col gap-1.5 transition-all ${
                toast.severity === 'CRITICAL'
                  ? 'bg-rose-950/95 border-rose-500/80 text-rose-100 ring-1 ring-rose-500/30'
                  : 'bg-amber-950/95 border-amber-500/80 text-amber-100 ring-1 ring-amber-500/30'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold font-mono tracking-wide flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      toast.severity === 'CRITICAL' ? 'bg-rose-400 animate-ping' : 'bg-amber-400'
                    }`}
                  />
                  {toast.title}
                </span>
                <button
                  onClick={() => setActiveToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                  className="text-slate-400 hover:text-white text-xs px-1 font-mono transition-colors"
                >
                  ✕
                </button>
              </div>
              <p className="text-[11px] opacity-90 font-mono leading-relaxed">{toast.message}</p>
              <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[10px] font-mono">
                <span className="text-slate-400">{new Date(toast.timestamp).toLocaleTimeString()}</span>
                <button
                  onClick={() => {
                    setActiveTab('investigation-centre');
                    setActiveToasts((prev) => prev.filter((t) => t.id !== toast.id));
                  }}
                  className="font-bold underline text-cyan-300 hover:text-cyan-200 transition-colors"
                >
                  View in Investigation Centre &rarr;
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
