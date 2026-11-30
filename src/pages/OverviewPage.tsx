import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  CreditCard,
  Database,
  DollarSign,
  Eye,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { MetricCard } from '../components/common/MetricCard';
import { AreaChart, BarChart } from '../components/common/SvgChart';
import {
  BackendEvaluationData,
  LatencyTelemetry,
  OperationalMetrics,
  SystemConfig,
  Transaction,
} from '../types';

interface OverviewPageProps {
  metrics: OperationalMetrics;
  telemetry: LatencyTelemetry;
  config: SystemConfig;
  modelEvaluation: BackendEvaluationData | null;
  recentTransactions: Transaction[];
  onSelectTransaction: (tx: Transaction) => void;
  onOpenInjectModal: () => void;
  onNavigateToLive: () => void;
  onNavigateToCases: () => void;
  onNavigateToDatasetHub?: () => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  metrics,
  telemetry,
  config,
  modelEvaluation,
  recentTransactions,
  onSelectTransaction,
  onOpenInjectModal,
  onNavigateToLive,
  onNavigateToCases,
  onNavigateToDatasetHub,
}) => {
  const timePoints = recentTransactions
    .slice(0, 15)
    .reverse()
    .map((tx) => ({
      label: tx.timestamp.substring(11, 19),
      value: tx.amount,
      secondaryValue: tx.decision !== 'APPROVED' ? tx.amount : 0,
    }));

  const typeCounts: Record<string, { total: number; fraud: number }> = {
    PAYMENT: { total: 0, fraud: 0 },
    TRANSFER: { total: 0, fraud: 0 },
    CASH_OUT: { total: 0, fraud: 0 },
    CASH_IN: { total: 0, fraud: 0 },
    DEBIT: { total: 0, fraud: 0 },
  };

  recentTransactions.forEach((t) => {
    if (typeCounts[t.type]) {
      typeCounts[t.type].total++;
      if (t.decision !== 'APPROVED') {
        typeCounts[t.type].fraud++;
      }
    }
  });

  const barData = Object.entries(typeCounts).map(([type, counts]) => ({
    label: type,
    value: counts.total,
    color: counts.fraud > 0 ? 'bg-rose-500/80 hover:bg-rose-400' : 'bg-cyan-500/80 hover:bg-cyan-400',
  }));

  const riskBuckets = [
    { label: '0 - 20 (Low)', min: 0, max: 20, count: 0, color: 'bg-emerald-500/70' },
    { label: '21 - 44 (Safe)', min: 21, max: 44, count: 0, color: 'bg-cyan-500/70' },
    { label: '45 - 74 (Review)', min: 45, max: 74, count: 0, color: 'bg-amber-500/70' },
    { label: '75 - 100 (Block)', min: 75, max: 100, count: 0, color: 'bg-rose-500/80' },
  ];

  recentTransactions.forEach((t) => {
    const bucket = riskBuckets.find((b) => t.riskScore100 >= b.min && t.riskScore100 <= b.max);
    if (bucket) bucket.count++;
  });

  const riskHistogramData = riskBuckets.map((b) => ({
    label: b.label,
    value: b.count,
    color: b.color,
  }));

  const evalEnsemble = modelEvaluation?.evaluation_report?.models?.ensemble;
  const evalTestCount = modelEvaluation?.evaluation_report?.split_counts?.test;

  return (
    <div className="space-y-6 select-none">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100 tracking-tight">Executive Risk Overview</h1>
          <p className="text-xs text-slate-400 mt-1">
            Real-time pre-authorization financial surveillance backed by trained GBDT &amp; calibrated Isolation Forest models
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={onOpenInjectModal}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded transition-colors shadow-sm"
          >
            <Zap className="w-3.5 h-3.5 fill-current" />
            <span>Score Transaction</span>
          </button>
          <button
            onClick={onNavigateToCases}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded transition-colors"
          >
            <Briefcase className="w-3.5 h-3.5 text-cyan-400" />
            <span>SIU Cases ({metrics.confirmedFraudCasesCount})</span>
          </button>
          <button
            onClick={onNavigateToLive}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded transition-colors"
          >
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
            <span>Live Stream</span>
          </button>
          {onNavigateToDatasetHub && (
            <button
              onClick={onNavigateToDatasetHub}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-cyan-950/80 hover:bg-cyan-900 text-cyan-300 border border-cyan-800/60 rounded transition-colors"
            >
              <Database className="w-3.5 h-3.5 text-cyan-400" />
              <span>Dataset Hub</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <MetricCard
          title="Total Transactions"
          value={metrics.totalTransactions.toLocaleString()}
          subtitle="Persisted in SQL ledger"
          icon={CreditCard}
          accentColor="slate"
        />
        <MetricCard
          title="Gross Payment Flow"
          value={`$${Math.round(metrics.totalVolumeUSD).toLocaleString()}`}
          subtitle="Observed recent ledger"
          icon={DollarSign}
          accentColor="cyan"
        />
        <MetricCard
          title="Flagged (Under Review)"
          value={metrics.flaggedCount.toLocaleString()}
          subtitle={`$${Math.round(metrics.flaggedVolumeUSD).toLocaleString()} in review`}
          icon={AlertTriangle}
          accentColor="amber"
        />
        <MetricCard
          title="Intercepted (Blocked)"
          value={metrics.blockedCount.toLocaleString()}
          subtitle={`$${Math.round(metrics.blockedVolumeUSD).toLocaleString()} blocked`}
          icon={ShieldAlert}
          accentColor="rose"
        />
        <MetricCard
          title="Confirmed Fraud Cases"
          value={metrics.confirmedFraudCasesCount.toLocaleString()}
          subtitle={`$${Math.round(metrics.confirmedFraudValueUSD).toLocaleString()} confirmed`}
          icon={Briefcase}
          accentColor="rose"
        />
        <MetricCard
          title="Measured Latency"
          value={metrics.totalTransactions > 0 ? `${metrics.currentProcessingLatencyMs.toFixed(2)} ms` : '—'}
          subtitle={
            metrics.totalTransactions > 0
              ? `Flag+Block rate: ${metrics.fraudRatePercent.toFixed(1)}%`
              : 'Awaiting scored transactions'
          }
          icon={Activity}
          accentColor="emerald"
        />
      </div>

      {/* Visual Analytics Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono">
                Transaction Volume &amp; Suspicious Outliers ($ USD)
              </div>
              <div className="text-[11px] text-slate-400">
                Cyan: Gross volume · Rose: Flagged/Blocked volume
              </div>
            </div>
            <span className="text-[10px] font-mono text-cyan-400">Live Window</span>
          </div>

          <AreaChart
            data={timePoints}
            height={200}
            valuePrefix="$"
            strokeColor="#06b6d4"
            secondaryStroke="#f43f5e"
          />
        </div>

        <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono">
                Volume Distribution by Channel
              </div>
              <div className="text-[11px] text-slate-400">
                Rose indicates channels where flagged or blocked transactions occurred
              </div>
            </div>
            <span className="text-[10px] font-mono text-slate-400">Pre-Auth Schema</span>
          </div>

          <BarChart data={barData} height={180} valueSuffix=" tx" />
        </div>
      </div>

      {/* Risk Histogram & Trained Model Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-1 p-5 rounded-lg bg-slate-900/90 border border-slate-800">
          <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono mb-1">
            Risk Score Distribution (0-100)
          </div>
          <div className="text-[11px] text-slate-400 mb-2">
            Composite ensemble score breakdown
          </div>
          <BarChart data={riskHistogramData} height={160} valueSuffix=" tx" />
        </div>

        <div className="lg:col-span-2 p-5 rounded-lg bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
          <div>
            <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono mb-1">
              Pre-Authorization Hybrid ML &amp; Policy Architecture
            </div>
            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Transactions are scored strictly from pre-authorization attributes by trained scikit-learn models: a supervised Gradient Boosting Classifier ({Math.round(config.gbdtWeight * 100)}%) combined with a calibrated unsupervised Isolation Forest ({Math.round(config.iforestWeight * 100)}%), alongside separated deterministic policy guardrails and local feature ablation explanations.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-3 font-mono text-xs pt-3 border-t border-slate-800">
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800/80">
              <div className="text-slate-400 text-[10px]">Ensemble Policy</div>
              <div className="text-slate-200 font-bold mt-0.5">
                {modelEvaluation?.model_version || 'Backend Required'}
              </div>
              <div className="text-[10px] text-cyan-400 mt-1">
                Flag: {(config.flagThreshold * 100).toFixed(0)} · Block: {(config.blockThreshold * 100).toFixed(0)}
              </div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800/80">
              <div className="text-slate-400 text-[10px]">Holdout Benchmark (n={evalTestCount ?? '—'})</div>
              <div className="text-emerald-400 font-bold mt-0.5">
                {evalEnsemble ? `PR-AUC ${evalEnsemble.pr_auc.toFixed(3)}` : 'Unavailable'}
              </div>
              <div className="text-[10px] text-slate-400 mt-1">
                {evalEnsemble
                  ? `F1 ${(evalEnsemble.f1_score * 100).toFixed(1)}% · FPR ${(evalEnsemble.false_positive_rate * 100).toFixed(1)}%`
                  : 'Connect FastAPI to load report'}
              </div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800/80">
              <div className="text-slate-400 text-[10px]">Measured API Latency</div>
              <div className="text-cyan-400 font-bold mt-0.5">
                {telemetry.sampleCount > 0 ? `${telemetry.avgLatencyMs.toFixed(2)} ms / tx` : '—'}
              </div>
              <div className="text-[10px] text-slate-400 mt-1">
                {telemetry.sampleCount > 0 ? `P95: ${telemetry.p95LatencyMs.toFixed(2)} ms` : 'No samples yet'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Recent Activity Table */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono">
              Persisted Transaction Stream
            </div>
            <span className="text-slate-600">·</span>
            <span className="text-xs text-slate-400">Backend-scored payment decisions</span>
          </div>

          <button
            onClick={onNavigateToLive}
            className="flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 font-medium transition-colors"
          >
            <span>Full Stream Monitor</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-slate-950/60 text-slate-400 text-[11px] border-b border-slate-800">
              <tr>
                <th className="px-4 py-3 font-medium">Transaction ID</th>
                <th className="px-4 py-3 font-medium">Customer (Sender)</th>
                <th className="px-4 py-3 font-medium">Amount ($)</th>
                <th className="px-4 py-3 font-medium">Channel</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium">Risk Score</th>
                <th className="px-4 py-3 font-medium">Decision</th>
                <th className="px-4 py-3 font-medium text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {recentTransactions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-400 text-xs">
                    <div className="max-w-md mx-auto space-y-2">
                      <div className="text-sm font-semibold text-slate-300">0 Transactions Processed</div>
                      <p className="text-xs text-slate-500">
                        Submit a transaction via Score Transaction or replay a dataset in Live Monitoring to score via FastAPI.
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                recentTransactions.slice(0, 8).map((tx) => (
                  <tr
                    key={tx.id}
                    onClick={() => onSelectTransaction(tx)}
                    className="hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 text-cyan-300 font-semibold">{tx.id}</td>
                    <td className="px-4 py-3 text-slate-400">{tx.senderId}</td>
                    <td className="px-4 py-3 text-slate-200 font-bold tabular-nums">
                      ${tx.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-slate-300">{tx.type}</td>
                    <td className="px-4 py-3 text-slate-400 text-[10px]">
                      {tx.dataSource}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`tabular-nums font-bold ${
                          tx.riskScore100 >= config.blockThreshold * 100
                            ? 'text-rose-400'
                            : tx.riskScore100 >= config.flagThreshold * 100
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {tx.riskScore100}/100
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold text-[11px] ${
                          tx.decision === 'BLOCKED'
                            ? 'text-rose-400'
                            : tx.decision === 'FLAGGED'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {tx.decision === 'BLOCKED' && <ShieldAlert className="w-3.5 h-3.5" />}
                        {tx.decision === 'FLAGGED' && <AlertTriangle className="w-3.5 h-3.5" />}
                        {tx.decision === 'APPROVED' && <ShieldCheck className="w-3.5 h-3.5" />}
                        <span>{tx.decision}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTransaction(tx);
                        }}
                        className="p-1 rounded text-slate-400 hover:text-cyan-300 hover:bg-slate-800 transition-colors"
                        title="Inspect Transaction"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
