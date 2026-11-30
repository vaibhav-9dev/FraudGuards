import React, { useState } from 'react';
import { AlertTriangle, RefreshCw, ShieldAlert, X, Zap } from 'lucide-react';
import { StreamSimulator } from '../../services/streamSimulator';
import { Transaction, TransactionType } from '../../types';

interface InjectTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onInjected: (tx: Transaction) => void;
}

export const InjectTransactionModal: React.FC<InjectTransactionModalProps> = ({
  isOpen,
  onClose,
  onInjected,
}) => {
  const simulator = StreamSimulator.getInstance();
  const presets = simulator.getAvailablePresets();

  const [selectedPresetIndex, setSelectedPresetIndex] = useState<number>(0);
  const [senderId, setSenderId] = useState<string>(presets[0]?.payload.senderId || 'C1305486145');
  const [receiverId, setReceiverId] = useState<string>(presets[0]?.payload.receiverId || 'C553264065');
  const [type, setType] = useState<TransactionType>(presets[0]?.payload.type || 'TRANSFER');
  const [amount, setAmount] = useState<number>(presets[0]?.payload.amount || 181.0);
  const [oldBalanceOrig, setOldBalanceOrig] = useState<number>(presets[0]?.payload.oldBalanceOrig || 181.0);
  const [newBalanceOrig, setNewBalanceOrig] = useState<string>('');
  const [oldBalanceDest, setOldBalanceDest] = useState<number>(presets[0]?.payload.oldBalanceDest || 0);
  const [newBalanceDest, setNewBalanceDest] = useState<string>('');
  const [location, setLocation] = useState<string>('');
  const [deviceId, setDeviceId] = useState<string>('');
  const [step, setStep] = useState<number>(presets[0]?.payload.step || 1);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<Transaction | null>(null);

  if (!isOpen) return null;

  const handleSelectPreset = (index: number) => {
    setSelectedPresetIndex(index);
    setErrorMsg(null);
    const p = presets[index].payload;
    setType(p.type);
    setAmount(p.amount);
    setOldBalanceOrig(p.oldBalanceOrig);
    setNewBalanceOrig(p.newBalanceOrig !== undefined && p.newBalanceOrig !== null ? String(p.newBalanceOrig) : '');
    setOldBalanceDest(p.oldBalanceDest);
    setNewBalanceDest(p.newBalanceDest !== undefined && p.newBalanceDest !== null ? String(p.newBalanceDest) : '');
    if (p.senderId) setSenderId(p.senderId);
    if (p.receiverId) setReceiverId(p.receiverId);
    setLocation(p.location || '');
    setDeviceId(p.deviceId || '');
    if (p.step) setStep(p.step);
  };

  const handleExecuteInjection = async () => {
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const parsedNewOrig = newBalanceOrig.trim() === '' ? null : Number(newBalanceOrig);
      const parsedNewDest = newBalanceDest.trim() === '' ? null : Number(newBalanceDest);

      const tx = await simulator.injectTransaction({
        type,
        amount,
        oldBalanceOrig,
        newBalanceOrig: parsedNewOrig,
        oldBalanceDest,
        newBalanceDest: parsedNewDest,
        step,
        senderId: senderId.trim() || undefined,
        receiverId: receiverId.trim() || undefined,
        location: location.trim() || undefined,
        deviceId: deviceId.trim() || undefined,
        dataSource: 'MANUAL_INJECTION',
        isSimulatedDemo: false,
      });
      setLastResult(tx);
      onInjected(tx);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to score transaction via backend API.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm select-none">
      <div className="bg-slate-900 border border-slate-700 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded bg-rose-950/60 text-rose-400 border border-rose-500/30">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-100">Submit Live / Adversarial Transaction</div>
              <div className="text-[11px] text-slate-400">
                Dispatches directly to FastAPI <code className="text-cyan-300">POST /api/predict</code> using trained pre-auth ML models
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-xs text-slate-300 font-mono">
          {/* Preset Selector */}
          <div>
            <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-2">
              Select PaySim Scenario or Enter Custom Pre-Auth Payload
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {presets.map((preset, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSelectPreset(idx)}
                  className={`text-left p-3 rounded-lg border transition-all ${
                    selectedPresetIndex === idx
                      ? 'bg-cyan-950/40 border-cyan-500/50 text-cyan-200'
                      : 'bg-slate-950/40 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-xs text-slate-200">{preset.name}</span>
                    <span
                      className={`text-[9px] px-1.5 py-0.2 rounded font-bold ${
                        preset.category === 'ATTACK'
                          ? 'bg-rose-950/80 text-rose-300'
                          : 'bg-emerald-950/80 text-emerald-300'
                      }`}
                    >
                      {preset.category}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 line-clamp-2">{preset.description}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Form Fields */}
          <div className="p-4 rounded-lg bg-slate-950/60 border border-slate-800 space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Transaction Channel</label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value as TransactionType)}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                >
                  <option value="TRANSFER">TRANSFER (High Risk Channel)</option>
                  <option value="CASH_OUT">CASH_OUT (High Risk Channel)</option>
                  <option value="PAYMENT">PAYMENT (Standard POS)</option>
                  <option value="CASH_IN">CASH_IN (Deposit)</option>
                  <option value="DEBIT">DEBIT (Direct Debit)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Amount ($ USD)</label>
                <input
                  type="number"
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(Number(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Sender Account ID</label>
                <input
                  type="text"
                  value={senderId}
                  onChange={(e) => setSenderId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Recipient Account ID</label>
                <input
                  type="text"
                  value={receiverId}
                  onChange={(e) => setReceiverId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Origin Pre-Tx Balance ($)</label>
                <input
                  type="number"
                  step="any"
                  value={oldBalanceOrig}
                  onChange={(e) => setOldBalanceOrig(Number(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Destination Pre-Tx Balance ($)</label>
                <input
                  type="number"
                  step="any"
                  value={oldBalanceDest}
                  onChange={(e) => setOldBalanceDest(Number(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Origin Post-Settlement (Optional Audit Only)
                </label>
                <input
                  type="number"
                  step="any"
                  value={newBalanceOrig}
                  onChange={(e) => setNewBalanceOrig(e.target.value)}
                  placeholder="Omitted in pre-auth"
                  className="w-full bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-300 focus:outline-none focus:border-cyan-500 tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Dest Post-Settlement (Optional Audit Only)
                </label>
                <input
                  type="number"
                  step="any"
                  value={newBalanceDest}
                  onChange={(e) => setNewBalanceDest(e.target.value)}
                  placeholder="Omitted in pre-auth"
                  className="w-full bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-300 focus:outline-none focus:border-cyan-500 tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Device ID (Optional)</label>
                <input
                  type="text"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  placeholder="Not provided"
                  className="w-full bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Location (Optional)</label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Not provided"
                  className="w-full bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                />
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/50 text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {lastResult && (
            <div className="p-3.5 rounded-lg bg-slate-950 border border-slate-700/80 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs text-cyan-300 font-bold">{lastResult.id} Scored ({lastResult.modelVersion})</span>
                <span
                  className={`text-xs font-bold ${
                    lastResult.decision === 'BLOCKED'
                      ? 'text-rose-400'
                      : lastResult.decision === 'FLAGGED'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  DECISION: {lastResult.decision} ({lastResult.riskScore100}/100)
                </span>
              </div>
              <div className="text-[11px] text-slate-400">
                GBDT: <span className="text-slate-200">{(lastResult.gradientBoostingScore * 100).toFixed(1)}%</span> · iForest:{' '}
                <span className="text-slate-200">{(lastResult.isolationForestScore * 100).toFixed(1)}%</span> · Measured Latency:{' '}
                <span className="text-slate-200">{lastResult.latencyMs.totalProcessing.toFixed(3)} ms</span>
              </div>
              <div className="text-[11px] text-slate-400 italic">{lastResult.decisionReason}</div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-800 flex items-center justify-between">
          <div className="text-[11px] text-slate-500 font-mono">
            Pre-auth scope strictly excludes post-settlement balances
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 rounded transition-colors"
            >
              Done
            </button>
            <button
              onClick={handleExecuteInjection}
              disabled={isSubmitting}
              className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-slate-950 rounded transition-colors shadow-sm"
            >
              {isSubmitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5 fill-current" />}
              <span>{isSubmitting ? 'Scoring...' : 'Score & Persist'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
