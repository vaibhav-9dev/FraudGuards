import React from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { Transaction } from '../../types';

interface TransactionDetailModalProps {
  transaction: Transaction | null;
  onClose: () => void;
  onCreateCaseFromTx?: (txId: string) => void;
  onNavigateToCustomer?: (customerId: string) => void;
}

export const TransactionDetailModal: React.FC<TransactionDetailModalProps> = ({
  transaction,
  onClose,
  onCreateCaseFromTx,
  onNavigateToCustomer,
}) => {
  if (!transaction) return null;

  const getDecisionBadge = () => {
    switch (transaction.decision) {
      case 'APPROVED':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-emerald-400">
            <CheckCircle className="w-4 h-4" /> APPROVED
          </span>
        );
      case 'FLAGGED':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-amber-400">
            <AlertTriangle className="w-4 h-4" /> FLAGGED FOR REVIEW
          </span>
        );
      case 'BLOCKED':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-rose-400">
            <ShieldAlert className="w-4 h-4" /> BLOCKED
          </span>
        );
    }
  };

  const hasPostSettlement =
    transaction.newBalanceOrig !== null &&
    transaction.newBalanceOrig !== undefined &&
    transaction.newBalanceDest !== null &&
    transaction.newBalanceDest !== undefined;

  const postAuditEntries = Object.entries(transaction.postSettlementAudit || {});

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm select-none">
      <div className="bg-slate-900 border border-slate-700/90 rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <div className="text-lg font-bold font-mono text-slate-100">{transaction.id}</div>
            <span className="text-slate-600">·</span>
            <div>{getDecisionBadge()}</div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-cyan-300 border border-slate-700">
              {transaction.dataSource} · {transaction.featureScope || 'pre_auth'}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-6 text-xs text-slate-300">
          {/* Top Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-lg bg-slate-950/60 border border-slate-800 font-mono">
            <div>
              <div className="text-slate-500 text-[11px]">Amount</div>
              <div className="text-lg font-bold text-cyan-400 tabular-nums">
                ${transaction.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[11px]">Channel</div>
              <div className="text-sm font-semibold text-slate-200">{transaction.type}</div>
            </div>
            <div>
              <div className="text-slate-500 text-[11px]">Composite Risk Score</div>
              <div
                className={`text-lg font-bold tabular-nums ${
                  transaction.riskScore100 >= 75
                    ? 'text-rose-400'
                    : transaction.riskScore100 >= 45
                    ? 'text-amber-400'
                    : 'text-emerald-400'
                }`}
              >
                {transaction.riskScore100}/100
              </div>
            </div>
            <div>
              <div className="text-slate-500 text-[11px]">Measured Total Latency</div>
              <div className="text-sm font-bold text-slate-200 tabular-nums">
                {transaction.latencyMs.totalProcessing.toFixed(3)} ms
              </div>
            </div>
          </div>

          {/* Account Balances Matrix */}
          <div>
            <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider mb-2">
              Pre-Auth Origin &amp; Recipient Balances
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-lg bg-slate-950/40 border border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-slate-400">Customer (Origin)</span>
                  <div className="flex items-center gap-1.5 font-mono text-cyan-300 font-bold">
                    <span>{transaction.senderId}</span>
                    {onNavigateToCustomer && (
                      <button
                        onClick={() => {
                          onNavigateToCustomer(transaction.senderId);
                          onClose();
                        }}
                        className="text-[10px] text-cyan-400 hover:underline inline-flex items-center gap-0.5 ml-1"
                      >
                        <Users className="w-3 h-3" /> Profile
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between font-mono py-1 border-b border-slate-800/60">
                  <span className="text-slate-500">Pre-Tx Balance:</span>
                  <span className="tabular-nums">${transaction.oldBalanceOrig.toLocaleString()}</span>
                </div>
                <div className="flex items-center justify-between font-mono py-1 border-b border-slate-800/60">
                  <span className="text-slate-500">Post-Settlement (Audit Only):</span>
                  <span className="tabular-nums">
                    {transaction.newBalanceOrig !== null && transaction.newBalanceOrig !== undefined
                      ? `$${transaction.newBalanceOrig.toLocaleString()}`
                      : 'Omitted (Pre-Auth)'}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono pt-2 text-[11px]">
                  <span className="text-slate-500">Requested Drain Ratio:</span>
                  <span className="text-cyan-300 font-bold tabular-nums">
                    {transaction.oldBalanceOrig > 0
                      ? `${((transaction.amount / transaction.oldBalanceOrig) * 100).toFixed(1)}%`
                      : 'No prior balance'}
                  </span>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-slate-950/40 border border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-slate-400">Recipient (Destination)</span>
                  <span className="font-mono text-cyan-300 font-bold">{transaction.receiverId}</span>
                </div>
                <div className="flex items-center justify-between font-mono py-1 border-b border-slate-800/60">
                  <span className="text-slate-500">Pre-Tx Balance:</span>
                  <span className="tabular-nums">${transaction.oldBalanceDest.toLocaleString()}</span>
                </div>
                <div className="flex items-center justify-between font-mono py-1 border-b border-slate-800/60">
                  <span className="text-slate-500">Post-Settlement (Audit Only):</span>
                  <span className="tabular-nums">
                    {transaction.newBalanceDest !== null && transaction.newBalanceDest !== undefined
                      ? `$${transaction.newBalanceDest.toLocaleString()}`
                      : 'Omitted (Pre-Auth)'}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono pt-2 text-[11px]">
                  <span className="text-slate-500">Context Metadata:</span>
                  <span className="text-slate-300">
                    {transaction.location || transaction.deviceId || 'None supplied'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Post-Settlement Investigation Audit (strictly separated from Pre-Auth ML) */}
          {(hasPostSettlement || postAuditEntries.length > 0) && (
            <div>
              <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider mb-2">
                Post-Settlement Reconciliation Audit (Excluded From Pre-Auth Inference)
              </div>
              <div className="p-3.5 rounded-lg bg-slate-950/60 border border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono text-xs">
                {postAuditEntries.map(([k, v]) => (
                  <div key={k}>
                    <div className="text-[10px] text-slate-500">{k}</div>
                    <div className="text-slate-200 font-semibold tabular-nums">
                      ${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Policy Guardrails (Separated from ML Probabilities) */}
          {transaction.triggeredRules && transaction.triggeredRules.length > 0 && (
            <div>
              <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider mb-2">
                Policy Guardrails {transaction.ruleOverride ? '(Rule Escalation Applied)' : '(Informational)'}
              </div>
              <div className="p-3.5 rounded-lg bg-rose-950/20 border border-rose-900/40 space-y-1.5 font-mono text-xs">
                {transaction.triggeredRules.map((rule, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-rose-300">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                    <span>{rule}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Multi-Model Trained ML Evaluation */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider">
                Trained Model Diagnostic Outputs ({transaction.modelVersion || 'backend'})
              </div>
              {transaction.mlDecision && (
                <span className="text-[10px] font-mono text-slate-400">
                  Pure ML Decision: <strong className="text-cyan-300">{transaction.mlDecision}</strong>
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-slate-950/40 border border-slate-800">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-medium text-slate-200">Gradient Boosting</span>
                  <span className="font-mono text-cyan-400 font-bold">
                    {(transaction.gradientBoostingScore * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="text-[10px] text-slate-500">Supervised GBDT pre-auth probability.</div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950/40 border border-slate-800">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-medium text-slate-200">Isolation Forest</span>
                  <span className="font-mono text-amber-400 font-bold">
                    {(transaction.isolationForestScore * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="text-[10px] text-slate-500">Calibrated unsupervised anomaly probability.</div>
              </div>

              <div className="p-3 rounded-lg bg-slate-950/40 border border-slate-800">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-medium text-slate-200">Random Forest Baseline</span>
                  <span className="font-mono text-indigo-400 font-bold">
                    {transaction.randomForestBaselineScore !== undefined
                      ? `${(transaction.randomForestBaselineScore * 100).toFixed(2)}%`
                      : 'N/A'}
                  </span>
                </div>
                <div className="text-[10px] text-slate-500">Trained RandomForest comparison model.</div>
              </div>
            </div>
          </div>

          {/* Real Local Ablation Explainability */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider">
                Local Feature Ablation &amp; Z-Score Attribution
              </div>
              <span className="text-[10px] font-mono text-slate-500">
                Method: {transaction.explainabilityMethod || 'LOCAL_ABLATION_AND_ZSCORE'}
              </span>
            </div>
            <div className="p-4 rounded-lg bg-slate-950/60 border border-slate-800 space-y-3">
              <div className="text-xs text-slate-300 font-medium pb-2 border-b border-slate-800">
                <span className="text-slate-400">Decision Rationale: </span>
                {transaction.decisionReason}
              </div>

              <div className="space-y-1.5">
                {transaction.featureContributions.map((fc, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2 rounded bg-slate-900/80 border border-slate-800/80 font-mono text-xs"
                  >
                    <div>
                      <span className="text-slate-300 font-semibold">{fc.label}</span>
                      <span className="text-slate-500 ml-2">({String(fc.value)})</span>
                      {fc.zScore !== undefined && (
                        <span className="text-slate-500 ml-2 text-[10px]">z={fc.zScore.toFixed(2)}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10px] font-bold ${
                          fc.impact === 'INCREASES_RISK' || fc.impact === 'HIGH_FRAUD'
                            ? 'text-rose-400'
                            : fc.impact === 'DECREASES_RISK' || fc.impact === 'LEGITIMATE'
                            ? 'text-emerald-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {fc.impact}
                      </span>
                      <span
                        className={`tabular-nums font-bold ${
                          fc.scoreContribution > 0
                            ? 'text-rose-400'
                            : fc.scoreContribution < 0
                            ? 'text-emerald-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {fc.scoreContribution > 0 ? `+${fc.scoreContribution.toFixed(4)}` : fc.scoreContribution.toFixed(4)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Measured Stage Latency Breakdown */}
          <div>
            <div className="text-[11px] font-mono text-slate-400 uppercase tracking-wider mb-2">
              Measured Processing Latency Breakdown (time.perf_counter)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center font-mono">
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-500">Feature Extraction</div>
                <div className="text-xs font-bold text-slate-200 mt-0.5">
                  {transaction.latencyMs.featureExtraction.toFixed(3)} ms
                </div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-500">Model Inference</div>
                <div className="text-xs font-bold text-slate-200 mt-0.5">
                  {transaction.latencyMs.modelInference.toFixed(3)} ms
                </div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-500">Local Ablation</div>
                <div className="text-xs font-bold text-slate-200 mt-0.5">
                  {(transaction.latencyMs.explainability ?? 0).toFixed(3)} ms
                </div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-500">Policy Rules</div>
                <div className="text-xs font-bold text-slate-200 mt-0.5">
                  {transaction.latencyMs.decisionRules.toFixed(3)} ms
                </div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-500">DB Persistence</div>
                <div className="text-xs font-bold text-slate-200 mt-0.5">
                  {transaction.latencyMs.dbPersistence.toFixed(3)} ms
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-800 flex items-center justify-between">
          <div className="text-[11px] text-slate-500 font-mono">
            Idempotency Key: {transaction.idempotencyKey || 'Auto-assigned'}
          </div>

          <div className="flex items-center gap-2">
            {onCreateCaseFromTx && transaction.decision !== 'APPROVED' && (
              <button
                onClick={() => {
                  onCreateCaseFromTx(transaction.id);
                  onClose();
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 rounded transition-colors"
              >
                <Briefcase className="w-3.5 h-3.5" />
                <span>Escalate to SIU Case</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
