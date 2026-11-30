import React from 'react';
import { Zap, Clock, Activity, Cpu, Database, CheckCircle, Download } from 'lucide-react';
import { MetricCard } from '../components/common/MetricCard';
import { AreaChart, BarChart } from '../components/common/SvgChart';
import { LatencyTelemetry, OperationalMetrics } from '../types';

interface LatencyAnalysisPageProps {
  telemetry: LatencyTelemetry;
  metrics: OperationalMetrics;
}

export const LatencyAnalysisPage: React.FC<LatencyAnalysisPageProps> = ({
  telemetry,
  metrics,
}) => {
  // Chart points from recent latency measurements
  const chartData = telemetry.recentHistory.map((h, i) => ({
    label: h.timestamp,
    value: h.latencyMs,
    secondaryValue: h.tps,
  }));

  // Latency breakdown for bar chart
  const breakdownData = [
    { label: 'Feature Extr.', value: telemetry.breakdown.featureExtractionAvg, color: 'bg-cyan-500/80 hover:bg-cyan-400' },
    { label: 'ML Inference', value: telemetry.breakdown.modelInferenceAvg, color: 'bg-indigo-500/80 hover:bg-indigo-400' },
    { label: 'Explainability', value: telemetry.breakdown.explainabilityAvg, color: 'bg-purple-500/80 hover:bg-purple-400' },
    { label: 'Rule Engine', value: telemetry.breakdown.rulesEngineAvg, color: 'bg-emerald-500/80 hover:bg-emerald-400' },
    { label: 'DB Write', value: telemetry.breakdown.dbWriteAvg, color: 'bg-amber-500/80 hover:bg-amber-400' },
  ];

  const handleExportLatencyReport = () => {
    const report = {
      generatedAt: new Date().toISOString(),
      sampleCount: telemetry.sampleCount,
      metrics: {
        avgLatencyMs: telemetry.avgLatencyMs,
        medianLatencyMs: telemetry.medianLatencyMs,
        p95LatencyMs: telemetry.p95LatencyMs,
        p99LatencyMs: telemetry.p99LatencyMs,
        maxLatencyMs: telemetry.maxLatencyMs,
        currentTPS: telemetry.currentTPS,
      },
      componentBreakdown: telemetry.breakdown,
      slaCompliance: {
        slaTargetMs: 25.0,
        withinTargetP99: telemetry.p99LatencyMs <= 25.0,
      },
    };

    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(report, null, 2));
    const dlAnchorElem = document.createElement('a');
    dlAnchorElem.setAttribute('href', dataStr);
    dlAnchorElem.setAttribute('download', `latency_analysis_report_${new Date().toISOString().substring(0, 10)}.json`);
    dlAnchorElem.click();
  };

  return (
    <div className="space-y-6 select-none">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100 tracking-tight">Latency &amp; SLA Engineering</h1>
          <p className="text-xs text-slate-400 mt-1">
            Real microsecond-resolution monotonic clock measurements (<code className="text-cyan-300 font-mono">performance.now()</code>) across pipeline stages
          </p>
        </div>

        <button
          onClick={handleExportLatencyReport}
          className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-cyan-400" />
          <span>Export Latency Report (JSON)</span>
        </button>
      </div>

      {/* Latency Percentile KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5 font-mono">
        <MetricCard
          title="Average Latency"
          value={`${telemetry.avgLatencyMs.toFixed(3)} ms`}
          subtitle="Total end-to-end"
          icon={Clock}
          accentColor="cyan"
        />
        <MetricCard
          title="Median (P50)"
          value={`${telemetry.medianLatencyMs.toFixed(3)} ms`}
          subtitle="50th percentile"
          icon={Zap}
          accentColor="emerald"
        />
        <MetricCard
          title="P95 Latency"
          value={`${telemetry.p95LatencyMs.toFixed(3)} ms`}
          subtitle="95th percentile"
          icon={Activity}
          accentColor="cyan"
        />
        <MetricCard
          title="P99 Latency"
          value={`${telemetry.p99LatencyMs.toFixed(3)} ms`}
          subtitle="99th percentile"
          icon={Clock}
          accentColor="amber"
        />
        <MetricCard
          title="Max Recorded"
          value={`${telemetry.maxLatencyMs.toFixed(3)} ms`}
          subtitle="Worst-case burst"
          icon={Zap}
          accentColor="rose"
        />
        <MetricCard
          title="Throughput (TPS)"
          value={`${telemetry.currentTPS} /s`}
          subtitle={`Peak: ${telemetry.peakTPS} TPS`}
          icon={Cpu}
          accentColor="emerald"
        />
      </div>

      {/* Latency Charts (2 Columns) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Real-Time Processing Latency History */}
        <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono">
                Recent Transaction Processing Latency (ms)
              </div>
              <div className="text-[11px] text-slate-400">
                Individual transaction end-to-end pipeline execution time
              </div>
            </div>
            <span className="text-[10px] font-mono text-cyan-400">SLA: &lt;10.0ms</span>
          </div>

          <AreaChart
            data={chartData}
            height={200}
            valueSuffix=" ms"
            strokeColor="#06b6d4"
          />
        </div>

        {/* Pipeline Stage Decomposition */}
        <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800">
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono">
                Pipeline Stage Decomposition (ms)
              </div>
              <div className="text-[11px] text-slate-400">
                Breakdown of where time is spent during per-transaction evaluation
              </div>
            </div>
            <span className="text-[10px] font-mono text-slate-400">Average Duration</span>
          </div>

          <BarChart data={breakdownData} height={180} valueSuffix=" ms" />
        </div>
      </div>

      {/* Production SLA & Hardware Budget Breakdown */}
      <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
        <div className="text-xs font-semibold text-slate-200 uppercase tracking-wider font-mono">
          Payment Gateway Latency &amp; Compute Breakdown
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
          <div className="p-4 rounded bg-slate-950/60 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Gateway Target Budget</span>
              <span className="text-emerald-400 font-bold">&lt; 25.0 ms</span>
            </div>
            <div className="text-slate-200 text-sm font-bold">
              Observed P99: {telemetry.p99LatencyMs.toFixed(3)} ms
            </div>
            <div className="text-[11px] text-slate-400">
              {telemetry.sampleCount > 0
                ? telemetry.p99LatencyMs <= 25.0
                  ? 'Observed P99 is within target authorization budget'
                  : 'Observed P99 exceeds 25.0 ms budget'
                : 'Ingest transactions to measure live P99 latency'}
            </div>
          </div>

          <div className="p-4 rounded bg-slate-950/60 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Inference vs Pipeline Ratio</span>
              <span className="text-cyan-400 font-bold">
                {telemetry.avgLatencyMs > 0
                  ? `${((telemetry.breakdown.modelInferenceAvg / telemetry.avgLatencyMs) * 100).toFixed(0)}% Compute`
                  : '0%'}
              </span>
            </div>
            <div className="text-slate-200 text-sm font-bold">
              Inference: {telemetry.breakdown.modelInferenceAvg.toFixed(3)} ms
            </div>
            <div className="text-[11px] text-slate-400">
              Explainability: {telemetry.breakdown.explainabilityAvg.toFixed(3)} ms · DB Write: {telemetry.breakdown.dbWriteAvg.toFixed(3)} ms
            </div>
          </div>

          <div className="p-4 rounded bg-slate-950/60 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Measured Sample Window</span>
              <span className="text-cyan-400 font-bold">perf_counter()</span>
            </div>
            <div className="text-slate-200 text-sm font-bold">
              Sample Size: {telemetry.sampleCount.toLocaleString()} tx
            </div>
            <div className="text-[11px] text-slate-400">
              Current stream throughput: {telemetry.currentTPS} TPS
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
