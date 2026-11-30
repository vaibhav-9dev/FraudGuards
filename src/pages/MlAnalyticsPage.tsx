import React, { useState } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  GitBranch,
  Info,
  Layers,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { ConfusionMatrix, PrCurveChart, RocCurveChart } from '../components/common/SvgChart';
import { BackendConnectionStatus } from '../services/storage';
import { BackendEvaluationData } from '../types';

interface MlAnalyticsPageProps {
  evaluation: BackendEvaluationData | null;
  backendStatus: BackendConnectionStatus;
  onRefresh: () => void;
}

export const MlAnalyticsPage: React.FC<MlAnalyticsPageProps> = ({
  evaluation,
  backendStatus,
  onRefresh,
}) => {
  const [activeModelTab, setActiveModelTab] = useState<
    'EVALUATION_OVERVIEW' | 'GRADIENT_BOOSTING' | 'RANDOM_FOREST' | 'ISOLATION_FOREST' | 'FEATURE_ENGINEERING'
  >('EVALUATION_OVERVIEW');

  if (!evaluation) {
    return (
      <div className="space-y-6 select-none">
        <div>
          <h1 className="text-xl font-bold text-slate-100 tracking-tight">
            Machine Learning Architecture &amp; Holdout Evaluation
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Real evaluation artifacts loaded from FastAPI <code className="text-cyan-300">GET /api/models/evaluation</code>
          </p>
        </div>

        <div className="p-6 rounded-lg bg-slate-900/90 border border-rose-500/40 text-xs font-mono space-y-3">
          <div className="flex items-center gap-2 text-rose-300 font-bold">
            <AlertTriangle className="w-4 h-4 text-rose-400" />
            <span>
              {backendStatus === 'MODEL_UNAVAILABLE'
                ? 'Model Artifacts Unavailable (HTTP 503)'
                : 'Backend API Disconnected — Model Evaluation Unavailable'}
            </span>
          </div>
          <p className="text-slate-400 font-sans">
            FRAUDGUARD AI strictly refuses to display fabricated offline benchmarks. Start the FastAPI backend with trained artifacts in <code className="text-cyan-300">backend/models/</code> and retry.
          </p>
          <button
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Load</span>
          </button>
        </div>
      </div>
    );
  }

  const report = evaluation.evaluation_report;
  const meta = evaluation.metadata;
  const ensemble = report.models.ensemble;
  const ensembleValThresh = report.models.ensemble_val_threshold;
  const gbdt = report.models.gbdt;
  const iforest = report.models.isolation_forest_calibrated;
  const rf = report.models.random_forest_baseline;

  const rocPoints = (report.roc_curve || []).map((p) => ({ fpr: p.x, tpr: p.y }));
  const prPoints = (report.pr_curve || []).map((p) => ({ recall: p.x, precision: p.y }));

  return (
    <div className="space-y-6 select-none">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-100 tracking-tight">
            Trained ML Architecture &amp; Chronological Evaluation
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Model release <code className="text-cyan-300 font-mono">{evaluation.model_version}</code> · Scope:{' '}
            <code className="text-emerald-300 font-mono">{meta.feature_scope}</code> · Trained {meta.trained_at}
          </p>
        </div>
        <button
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-mono self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Report</span>
        </button>
      </div>

      {/* Honest Dataset Provenance Callout */}
      <div className="p-4 rounded-lg bg-cyan-950/30 border border-cyan-800/40 text-xs text-slate-300 flex items-start gap-3">
        <Info className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold text-cyan-300 font-mono">
            {report.dataset_name} ({report.is_synthetic_fallback ? 'Synthetic Fallback' : 'PaySim Extract'})
          </div>
          <div className="text-slate-400 text-[11px] leading-relaxed">{report.dataset_note}</div>
          <div className="text-[11px] font-mono text-slate-300 pt-1">
            Chronological 3-way Split: Train={report.split_counts.train} (steps {report.step_ranges.train[0]}–{report.step_ranges.train[1]}, fraud={report.split_fraud_counts.train}) · Val={report.split_counts.validation} (steps {report.step_ranges.validation[0]}–{report.step_ranges.validation[1]}, fraud={report.split_fraud_counts.validation}) · Test={report.split_counts.test} (steps {report.step_ranges.test[0]}–{report.step_ranges.test[1]}, fraud={report.split_fraud_counts.test})
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 p-1 bg-slate-900 border border-slate-800 rounded-lg font-mono text-xs">
        {[
          { id: 'EVALUATION_OVERVIEW', label: 'Holdout Curves & Comparison' },
          { id: 'GRADIENT_BOOSTING', label: 'Gradient Boosting (GBDT)' },
          { id: 'RANDOM_FOREST', label: 'Random Forest Baseline' },
          { id: 'ISOLATION_FOREST', label: 'Calibrated Isolation Forest' },
          { id: 'FEATURE_ENGINEERING', label: 'Pre-Auth Features & Safeguards' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveModelTab(tab.id as any)}
            className={`py-1.5 px-3 rounded font-medium transition-colors ${
              activeModelTab === tab.id
                ? 'bg-slate-800 text-cyan-300 font-semibold shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeModelTab === 'EVALUATION_OVERVIEW' && (
        <div className="space-y-5">
          {/* Holdout KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5 font-mono">
            <div className="p-4 rounded-lg bg-slate-900/90 border border-slate-800">
              <div className="text-slate-500 text-[11px]">Test Accuracy</div>
              <div className="text-xl font-bold text-slate-100 mt-0.5 tabular-nums">
                {(ensemble.accuracy * 100).toFixed(2)}%
              </div>
              <div className="text-[10px] text-slate-400 mt-1">n={report.split_counts.test} holdout</div>
            </div>
            <div className="p-4 rounded-lg bg-slate-900/90 border border-slate-800">
              <div className="text-slate-500 text-[11px]">Precision</div>
              <div className="text-xl font-bold text-cyan-400 mt-0.5 tabular-nums">
                {(ensemble.precision * 100).toFixed(2)}%
              </div>
              <div className="text-[10px] text-slate-400 mt-1">At threshold {ensemble.threshold}</div>
            </div>
            <div className="p-4 rounded-lg bg-slate-900/90 border border-slate-800">
              <div className="text-slate-500 text-[11px]">Recall</div>
              <div className="text-xl font-bold text-emerald-400 mt-0.5 tabular-nums">
                {(ensemble.recall * 100).toFixed(2)}%
              </div>
              <div className="text-[10px] text-slate-400 mt-1">Fraud coverage</div>
            </div>
            <div className="p-4 rounded-lg bg-slate-900/90 border border-slate-800">
              <div className="text-slate-500 text-[11px]">PR-AUC / ROC-AUC</div>
              <div className="text-xl font-bold text-slate-100 mt-0.5 tabular-nums">
                {ensemble.pr_auc.toFixed(3)} / {ensemble.roc_auc.toFixed(3)}
              </div>
              <div className="text-[10px] text-slate-400 mt-1">Holdout ranking</div>
            </div>
            <div className="p-4 rounded-lg bg-slate-900/90 border border-slate-800">
              <div className="text-slate-500 text-[11px]">False Positive Rate</div>
              <div className="text-xl font-bold text-amber-400 mt-0.5 tabular-nums">
                {(ensemble.false_positive_rate * 100).toFixed(2)}%
              </div>
              <div className="text-[10px] text-slate-400 mt-1">Val opt thresh: {report.validation_threshold_selection.selected_threshold}</div>
            </div>
            <div className="p-4 rounded-lg bg-slate-900/90 border border-slate-800">
              <div className="text-slate-500 text-[11px]">Batch Inference</div>
              <div className="text-xl font-bold text-cyan-400 mt-0.5 tabular-nums">
                {report.measured_batch_inference_ms_per_tx.toFixed(3)} ms
              </div>
              <div className="text-[10px] text-slate-400 mt-1">Measured per tx</div>
            </div>
          </div>

          {/* Curves & Confusion Matrix */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
              <RocCurveChart points={rocPoints} auc={ensemble.roc_auc} height={230} />
            </div>
            <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
              <PrCurveChart points={prPoints} auc={ensemble.pr_auc} height={230} />
            </div>
            <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 flex flex-col justify-between">
              <div>
                <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono mb-2">
                  Holdout Confusion Matrix (Threshold {ensemble.threshold})
                </div>
                <div className="text-[11px] text-slate-400 mb-3">
                  Evaluated on chronological test partition (N = {report.split_counts.test})
                </div>
              </div>
              <ConfusionMatrix
                tp={ensemble.confusion_matrix.tp}
                tn={ensemble.confusion_matrix.tn}
                fp={ensemble.confusion_matrix.fp}
                fn={ensemble.confusion_matrix.fn}
              />
            </div>
          </div>

          {/* Model Comparison Table */}
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
            <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono mb-3">
              Trained Model Comparison (Chronological Test Partition, N = {report.split_counts.test})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-slate-950/60 text-slate-400 text-[11px] border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5">Model</th>
                    <th className="px-4 py-2.5">Threshold</th>
                    <th className="px-4 py-2.5">Precision</th>
                    <th className="px-4 py-2.5">Recall</th>
                    <th className="px-4 py-2.5">F1-Score</th>
                    <th className="px-4 py-2.5">ROC-AUC</th>
                    <th className="px-4 py-2.5">PR-AUC</th>
                    <th className="px-4 py-2.5">FPR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-300">
                  {[
                    {
                      name: `Dual Ensemble (${Math.round(evaluation.active_ensemble_config.gbdt_weight * 100)}% GBDT + ${Math.round(evaluation.active_ensemble_config.iforest_weight * 100)}% iForest)`,
                      m: ensemble,
                      highlight: true,
                    },
                    ...(ensembleValThresh
                      ? [{ name: 'Dual Ensemble (Val-Selected PR Threshold)', m: ensembleValThresh, highlight: false }]
                      : []),
                    { name: 'GradientBoostingClassifier (Supervised)', m: gbdt, highlight: false },
                    { name: 'IsolationForest (Unsupervised + Calibrated)', m: iforest, highlight: false },
                    { name: 'RandomForestClassifier (Baseline)', m: rf, highlight: false },
                  ].map((row, idx) => (
                    <tr key={idx} className={row.highlight ? 'bg-cyan-950/20' : ''}>
                      <td className={`px-4 py-3 ${row.highlight ? 'text-cyan-300 font-bold' : 'text-slate-200 font-semibold'}`}>
                        {row.name}
                      </td>
                      <td className="px-4 py-3">{row.m.threshold.toFixed(2)}</td>
                      <td className="px-4 py-3 text-cyan-400">{(row.m.precision * 100).toFixed(2)}%</td>
                      <td className="px-4 py-3 text-emerald-400">{(row.m.recall * 100).toFixed(2)}%</td>
                      <td className="px-4 py-3">{(row.m.f1_score * 100).toFixed(2)}%</td>
                      <td className="px-4 py-3 text-cyan-400">{row.m.roc_auc.toFixed(4)}</td>
                      <td className="px-4 py-3 text-emerald-400">{row.m.pr_auc.toFixed(4)}</td>
                      <td className="px-4 py-3 text-amber-400">{(row.m.false_positive_rate * 100).toFixed(2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeModelTab === 'GRADIENT_BOOSTING' && (
        <div className="space-y-5">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
            <div className="flex items-center gap-2 text-cyan-400 text-xs font-mono font-semibold uppercase tracking-wider">
              <BrainCircuit className="w-4 h-4" />
              <span>Trained GradientBoostingClassifier (Pre-Auth Features Only)</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Fitted with balanced sample weights on the chronological training partition (seed={meta.random_seed}) using a persisted <code className="text-cyan-300 font-mono">SimpleImputer(median) + StandardScaler</code> preprocessor. Produces real class-1 probabilities via <code className="text-cyan-300 font-mono">predict_proba</code>.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono text-xs pt-2">
              <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
                <div className="text-slate-500 text-[10px]">Test Precision</div>
                <div className="text-cyan-400 font-bold mt-0.5">{(gbdt.precision * 100).toFixed(2)}%</div>
              </div>
              <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
                <div className="text-slate-500 text-[10px]">Test Recall</div>
                <div className="text-emerald-400 font-bold mt-0.5">{(gbdt.recall * 100).toFixed(2)}%</div>
              </div>
              <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
                <div className="text-slate-500 text-[10px]">PR-AUC</div>
                <div className="text-slate-100 font-bold mt-0.5">{gbdt.pr_auc.toFixed(4)}</div>
              </div>
              <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
                <div className="text-slate-500 text-[10px]">ROC-AUC</div>
                <div className="text-slate-100 font-bold mt-0.5">{gbdt.roc_auc.toFixed(4)}</div>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
            <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono mb-3">
              Trained GBDT Feature Importances
            </div>
            <div className="space-y-3">
              {(report.feature_importances || []).map((feat, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-200 font-semibold">{feat.feature}</span>
                    <span className="text-cyan-400 font-bold tabular-nums">
                      {(feat.importance * 100).toFixed(2)}%
                    </span>
                  </div>
                  <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800">
                    <div
                      className="bg-cyan-500 h-full rounded-full transition-all"
                      style={{ width: `${Math.min(100, feat.importance * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeModelTab === 'RANDOM_FOREST' && (
        <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-mono font-semibold uppercase tracking-wider">
            <GitBranch className="w-4 h-4" />
            <span>Trained RandomForestClassifier Baseline</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Genuine scikit-learn <code className="text-cyan-300 font-mono">RandomForestClassifier(class_weight="balanced")</code> trained on the exact same chronological split and pre-auth feature vector as GBDT for direct apples-to-apples comparison.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono text-xs pt-2">
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">Test Precision</div>
              <div className="text-cyan-400 font-bold mt-0.5">{(rf.precision * 100).toFixed(2)}%</div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">Test Recall</div>
              <div className="text-emerald-400 font-bold mt-0.5">{(rf.recall * 100).toFixed(2)}%</div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">PR-AUC</div>
              <div className="text-slate-100 font-bold mt-0.5">{rf.pr_auc.toFixed(4)}</div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">FPR</div>
              <div className="text-amber-400 font-bold mt-0.5">{(rf.false_positive_rate * 100).toFixed(2)}%</div>
            </div>
          </div>
        </div>
      )}

      {activeModelTab === 'ISOLATION_FOREST' && (
        <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
          <div className="flex items-center gap-2 text-amber-400 text-xs font-mono font-semibold uppercase tracking-wider">
            <Layers className="w-4 h-4" />
            <span>Trained IsolationForest + Validation Calibrator</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            The <code className="text-cyan-300 font-mono">IsolationForest</code> is fitted strictly on legitimate training records (<code className="text-cyan-300 font-mono">y_train == 0</code>). Its raw <code className="text-cyan-300 font-mono">-decision_function(x)</code> anomaly signal is then calibrated on the separate validation partition using <code className="text-cyan-300 font-mono">StandardScaler + LogisticRegression(class_weight="balanced")</code> before ensemble blending.
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono text-xs pt-2">
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">Calibrated Precision</div>
              <div className="text-cyan-400 font-bold mt-0.5">{(iforest.precision * 100).toFixed(2)}%</div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">Calibrated Recall</div>
              <div className="text-emerald-400 font-bold mt-0.5">{(iforest.recall * 100).toFixed(2)}%</div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">PR-AUC</div>
              <div className="text-slate-100 font-bold mt-0.5">{iforest.pr_auc.toFixed(4)}</div>
            </div>
            <div className="p-3 rounded bg-slate-950/60 border border-slate-800">
              <div className="text-slate-500 text-[10px]">FPR</div>
              <div className="text-amber-400 font-bold mt-0.5">{(iforest.false_positive_rate * 100).toFixed(2)}%</div>
            </div>
          </div>
        </div>
      )}

      {activeModelTab === 'FEATURE_ENGINEERING' && (
        <div className="space-y-5">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="flex items-center gap-2 text-emerald-400 text-xs font-mono font-semibold uppercase tracking-wider">
              <ShieldCheck className="w-4 h-4" />
              <span>Temporal Validity &amp; Target Leakage Prevention</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300">
              <div className="p-3.5 rounded bg-slate-950/60 border border-slate-800/80 space-y-1.5">
                <div className="flex items-center gap-1.5 text-emerald-300 font-semibold font-mono">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Zero Post-Settlement &amp; Target Leakage</span>
                </div>
                <p className="text-slate-400 leading-relaxed text-[11px]">
                  <code className="text-cyan-300 font-mono">newbalanceOrig</code>, <code className="text-cyan-300 font-mono">newbalanceDest</code>, <code className="text-cyan-300 font-mono">isFraud</code>, and <code className="text-cyan-300 font-mono">isFlaggedFraud</code> are strictly excluded from pre-authorization model inputs.
                </p>
              </div>
              <div className="p-3.5 rounded bg-slate-950/60 border border-slate-800/80 space-y-1.5">
                <div className="flex items-center gap-1.5 text-emerald-300 font-semibold font-mono">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Active Pre-Auth Feature Vector ({meta.feature_names.length} features)</span>
                </div>
                <p className="text-slate-400 leading-relaxed text-[11px] font-mono">
                  {meta.feature_names.join(', ')}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
