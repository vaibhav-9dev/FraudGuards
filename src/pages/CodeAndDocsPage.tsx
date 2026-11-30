import React, { useState } from 'react';
import {
  FileCode2,
  Terminal,
  BookOpen,
  Copy,
  Check,
  Cpu,
  Layers,
  Server,
  Download,
  Database,
  ExternalLink,
  Cloud,
  Globe,
} from 'lucide-react';

export const CodeAndDocsPage: React.FC = () => {
  const [activeSection, setActiveSection] = useState<'DEPLOYMENT' | 'PAYSIM_DATASET' | 'LOCAL_RUN' | 'FASTAPI_CODE' | 'KAFKA_CODE' | 'DOCKER' | 'ACADEMIC_DOCS'>('DEPLOYMENT');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="space-y-6 select-none">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100 tracking-tight">
            Deployment Architecture, Source Code &amp; Academic Documentation
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Deploy FRAUDGUARD AI to cloud servers or serverless hosts, inspect production Python 3.11+ source code, and review documentation
          </p>
        </div>
        <a
          href="/FRAUDGUARD_AI_Presentation.pdf"
          download="FRAUDGUARD_AI_Presentation.pdf"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-xs font-semibold transition-all hover:scale-[1.02] shadow-sm shrink-0"
        >
          <Download className="w-4 h-4 text-cyan-400" />
          <span>Download 12-Slide Deck (PDF)</span>
        </a>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 p-1 bg-slate-900 border border-slate-800 rounded-lg">
        {[
          { id: 'DEPLOYMENT', label: 'Cloud Deployment Guide', icon: Cloud },
          { id: 'PAYSIM_DATASET', label: 'Kaggle PaySim Dataset', icon: Database },
          { id: 'LOCAL_RUN', label: 'Local Execution Guide', icon: Terminal },
          { id: 'FASTAPI_CODE', label: 'Python FastAPI Backend', icon: Server },
          { id: 'KAFKA_CODE', label: 'Kafka Streaming Engine', icon: Cpu },
          { id: 'DOCKER', label: 'Docker & Compose', icon: Layers },
          { id: 'ACADEMIC_DOCS', label: 'Documentation & Reports', icon: BookOpen },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveSection(tab.id as any)}
              className={`flex items-center gap-2 py-1.5 px-3 rounded text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-slate-800 text-cyan-300 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Cloud & Production Deployment Guide */}
      {activeSection === 'DEPLOYMENT' && (
        <div className="space-y-6">
          {/* Quick Summary Banner */}
          <div className="p-5 rounded-lg bg-gradient-to-r from-cyan-950/40 via-slate-900 to-slate-900 border border-cyan-800/40 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cloud className="w-5 h-5 text-cyan-400" />
                <span className="text-sm font-semibold text-slate-100">Production Cloud Deployment Guide</span>
              </div>
              <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-cyan-950 border border-cyan-700/60 text-cyan-300 font-mono">
                Multi-Target Ready
              </span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              FRAUDGUARD AI can be deployed in multiple form-factors depending on your requirements: from instant zero-config static hosting (Vercel / Netlify / Cloud Run) to single-command container orchestration (Docker Compose on AWS EC2 / GCP / DigitalOcean) or enterprise distributed cloud infrastructure.
            </p>
          </div>

          {/* Strategy 1: Docker Compose */}
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-emerald-400 font-mono uppercase tracking-wider">
                  Option 1: One-Command Full Stack (Docker Compose) - Recommended
                </span>
                <p className="text-xs text-slate-400 mt-1">
                  Runs the complete enterprise topology: React Frontend (port 3000), Python FastAPI backend (port 8000), Apache Kafka broker (port 9092), Zookeeper, and PostgreSQL database.
                </p>
              </div>
              <button
                onClick={() =>
                  copyToClipboard(
                    '# 1. Clone repository\ngit clone https://github.com/organization/RealTime-Fraud-Detection.git\ncd RealTime-Fraud-Detection\n\n# 2. Configure environment\ncp .env.example .env\n\n# 3. Launch all services\ndocker-compose up -d --build\n\n# 4. Verify status\ndocker-compose ps',
                    'docker-all-step'
                  )
                }
                className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300 font-mono bg-slate-950 px-2.5 py-1 rounded border border-slate-800"
              >
                {copiedId === 'docker-all-step' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === 'docker-all-step' ? 'Copied' : 'Copy Commands'}</span>
              </button>
            </div>

            <pre className="p-4 bg-slate-950 border border-slate-800 rounded text-cyan-300 font-mono text-xs overflow-x-auto">
{`# 1. Clone repository
git clone https://github.com/organization/RealTime-Fraud-Detection.git
cd RealTime-Fraud-Detection

# 2. Configure environment (optional custom keys)
cp .env.example .env

# 3. Launch all services in background
docker-compose up -d --build

# 4. Check container health
docker-compose ps`}
            </pre>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] font-mono">
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-400">Frontend UI:</div>
                <div className="text-emerald-400 font-semibold">http://localhost:3000</div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-400">FastAPI &amp; Docs:</div>
                <div className="text-cyan-400 font-semibold">http://localhost:8000/docs</div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-400">Kafka Broker:</div>
                <div className="text-purple-400 font-semibold">localhost:9092</div>
              </div>
              <div className="p-2.5 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-400">PostgreSQL DB:</div>
                <div className="text-amber-400 font-semibold">localhost:5432</div>
              </div>
            </div>
          </div>

          {/* Strategy 2: Web Applet / Vercel Deployment */}
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-cyan-400 font-mono uppercase tracking-wider flex items-center gap-2">
                  <Globe className="w-4 h-4 text-cyan-400" />
                  Option 2: Deploy to Vercel (Multi-Service Vite + FastAPI)
                </span>
                <p className="text-xs text-slate-400 mt-1">
                  Configured via <code className="text-cyan-300 font-mono">vercel.json</code> services mode: <code className="text-cyan-300 font-mono">app</code> (Vite frontend) + <code className="text-cyan-300 font-mono">backend</code> (Python FastAPI serving real trained <code className="text-cyan-300 font-mono">.joblib</code> models). For persistent cloud state across serverless invocations, set <code className="text-cyan-300 font-mono">DATABASE_URL</code> to a managed PostgreSQL database and set <code className="text-cyan-300 font-mono">JWT_SECRET</code>.
                </p>
              </div>
              <button
                onClick={() =>
                  copyToClipboard(
                    '# Deploy multi-service project via Vercel CLI:\nnpm i -g vercel\nvercel login\nvercel --prod\n\n# Local multi-service test:\nvercel dev',
                    'vercel-step'
                  )
                }
                className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300 font-mono bg-slate-950 px-2.5 py-1 rounded border border-slate-800"
              >
                {copiedId === 'vercel-step' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === 'vercel-step' ? 'Copied' : 'Copy Vercel CLI'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded bg-slate-950 border border-slate-800 space-y-2">
                <div className="text-cyan-300 font-bold font-mono">Method A: Vercel Web Dashboard (GitHub)</div>
                <ol className="text-[11px] text-slate-400 space-y-1 list-decimal list-inside font-mono">
                  <li>Push code (including <span className="text-slate-200">backend/models/*.joblib</span>) to GitHub.</li>
                  <li>Go to <span className="text-slate-200">vercel.com/new</span> &amp; import your repository.</li>
                  <li>Vercel reads <span className="text-cyan-300">vercel.json</span> services (<span className="text-slate-200">app</span> + <span className="text-slate-200">backend</span>).</li>
                  <li>Set <span className="text-slate-200">DATABASE_URL</span> (PostgreSQL) &amp; <span className="text-slate-200">JWT_SECRET</span> in Project Settings.</li>
                  <li>Click <span className="text-emerald-400 font-bold">Deploy</span>; <span className="text-slate-200">/api/*</span> routes to FastAPI.</li>
                </ol>
              </div>
              <div className="p-3.5 rounded bg-slate-950 border border-slate-800 space-y-2">
                <div className="text-cyan-300 font-bold font-mono">Method B: Vercel CLI</div>
                <pre className="p-2 rounded bg-slate-900 border border-slate-800 text-[10px] text-emerald-400 overflow-x-auto font-mono">
{`# 1. Install CLI
npm i -g vercel

# 2. Test both Vite + FastAPI services locally
vercel dev

# 3. Deploy to production
vercel --prod`}
                </pre>
                <div className="text-[10px] text-slate-500 font-mono">
                  Note: SQLite on serverless is ephemeral; configure PostgreSQL DATABASE_URL in production.
                </div>
              </div>
            </div>
          </div>

          {/* Strategy 3: Cloud Native / Production Architecture */}
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
            <span className="text-xs font-semibold text-purple-400 font-mono uppercase tracking-wider">
              Option 3: Enterprise Cloud Architecture (AWS / GCP)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
              <div className="p-3 rounded bg-slate-950 border border-slate-800 space-y-1">
                <div className="text-slate-200 font-bold">1. Ingestion &amp; Queues</div>
                <p className="text-[11px] text-slate-400 font-sans">
                  Use Amazon MSK or Confluent Cloud with partitions scaled for 10,000+ TPS. Dead-Letter Queues (DLQ) catch malformed payloads.
                </p>
              </div>
              <div className="p-3 rounded bg-slate-950 border border-slate-800 space-y-1">
                <div className="text-slate-200 font-bold">2. Compute &amp; Inference</div>
                <p className="text-[11px] text-slate-400 font-sans">
                  Deploy FastAPI backend on AWS ECS Fargate or Google Cloud Run with autoscaling (min 2 instances, CPU target 70%).
                </p>
              </div>
              <div className="p-3 rounded bg-slate-950 border border-slate-800 space-y-1">
                <div className="text-slate-200 font-bold">3. Persistence &amp; Cache</div>
                <p className="text-[11px] text-slate-400 font-sans">
                  Amazon RDS PostgreSQL 15 or GCP Cloud SQL with Redis cluster for high-velocity customer velocity counting.
                </p>
              </div>
            </div>
          </div>

          {/* Smoke Tests & Verification */}
          <div className="p-4 rounded bg-slate-950 border border-slate-800 space-y-2 font-mono">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-200">
                Post-Deployment Smoke Tests &amp; Verification
              </span>
              <button
                onClick={() =>
                  copyToClipboard(
                    'curl -s http://localhost:8000/health | jq .\ncurl -I http://localhost:3000',
                    'smoke-step'
                  )
                }
                className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300 font-mono"
              >
                {copiedId === 'smoke-step' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === 'smoke-step' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="p-3 bg-slate-900 rounded text-cyan-300 text-xs overflow-x-auto">
{`# 1. Check API Health
curl -s http://localhost:8000/health | jq .

# 2. Check UI HTTP 200
curl -I http://localhost:3000`}
            </pre>
          </div>
        </div>
      )}

      {/* 0. Kaggle PaySim Dataset Integration */}
      {activeSection === 'PAYSIM_DATASET' && (
        <div className="space-y-4 font-mono">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-cyan-400 uppercase tracking-wider">
                PaySim Benchmark Dataset (ealaxi/paysim1)
              </div>
              <a
                href="https://www.kaggle.com/datasets/ealaxi/paysim1"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
              >
                <span>kaggle.com/datasets/ealaxi/paysim1</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed font-sans">
              PaySim simulates mobile money transactions based on a sample of real financial logs from an African mobile financial service.
              It represents 30 days of activity (744 steps/hours) comprising 6,362,620 transactions and 8,213 verified fraud events.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 text-xs">
              <div className="p-3 rounded bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="text-cyan-300 font-bold">PaySim Column Definitions</div>
                <ul className="text-[11px] text-slate-400 space-y-1 list-disc list-inside">
                  <li><span className="text-slate-200">step:</span> Simulation chronological hour (1-744)</li>
                  <li><span className="text-slate-200">type:</span> CASH_IN, CASH_OUT, DEBIT, PAYMENT, TRANSFER</li>
                  <li><span className="text-slate-200">amount:</span> Transaction value in USD/currency</li>
                  <li><span className="text-slate-200">nameOrig:</span> Initiating customer account (e.g. C1231006815)</li>
                  <li><span className="text-slate-200">oldbalanceOrg / newbalanceOrig:</span> Balances before/after</li>
                  <li><span className="text-slate-200">nameDest:</span> Recipient (C: customer, M: merchant)</li>
                  <li><span className="text-slate-200">isFraud:</span> Ground-truth fraud label (1 or 0)</li>
                  <li><span className="text-slate-200">isFlaggedFraud:</span> Rule flag for transfers &gt; $200,000</li>
                </ul>
              </div>

              <div className="p-3 rounded bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="text-cyan-300 font-bold">Kaggle CLI Download &amp; Local Mounting</div>
                <div className="text-[11px] text-slate-400">
                  To load the full 500 MB CSV into FRAUDGUARD AI locally:
                </div>
                <pre className="p-2 rounded bg-slate-900 border border-slate-800 text-[10px] text-emerald-400 overflow-x-auto">
{`# 1. Download via official Kaggle CLI
kaggle datasets download -d ealaxi/paysim1

# 2. Extract into dataset/raw/ directory
unzip paysim1.zip -d dataset/raw/

# 3. Train models directly on real records
python backend/ml/trainer.py`}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1. Local Run Guide */}
      {activeSection === 'LOCAL_RUN' && (
        <div className="space-y-4">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="text-xs font-semibold text-cyan-400 uppercase tracking-wider font-mono">
              Running the React + FastAPI + Trained ML + Kafka Stack Locally
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              The React frontend routes all scoring, alert triage, case management, and evaluation telemetry through FastAPI (<code className="text-cyan-300 font-mono">/api/*</code>), which loads trained scikit-learn <code className="text-cyan-300 font-mono">.joblib</code> artifacts from <code className="text-cyan-300 font-mono">backend/models/</code> and fails closed with HTTP 503 if models are missing.
            </p>

            {/* Step 1: Install deps */}
            <div className="p-4 rounded bg-slate-950 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200 font-mono">
                  1. Install Python &amp; Node Dependencies (from Repository Root)
                </span>
                <button
                  onClick={() =>
                    copyToClipboard(
                      'python3 -m venv venv\nsource venv/bin/activate\npip install -r backend/requirements.txt\nnpm install',
                      'pip-step'
                    )
                  }
                  className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300 font-mono"
                >
                  {copiedId === 'pip-step' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'pip-step' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 bg-slate-900 rounded text-cyan-300 font-mono text-xs overflow-x-auto">
                python3 -m venv venv{'\n'}source venv/bin/activate{'\n'}pip install -r backend/requirements.txt{'\n'}npm install
              </pre>
            </div>

            {/* Step 2: Train Models & Start FastAPI */}
            <div className="p-4 rounded bg-slate-950 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200 font-mono">
                  2. Train Pre-Auth ML Models &amp; Start FastAPI Backend (Port 8000)
                </span>
                <button
                  onClick={() =>
                    copyToClipboard(
                      'python3 -m backend.ml.trainer\nuvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload',
                      'fastapi-step'
                    )
                  }
                  className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300 font-mono"
                >
                  {copiedId === 'fastapi-step' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'fastapi-step' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 bg-slate-900 rounded text-cyan-300 font-mono text-xs overflow-x-auto">
                python3 -m backend.ml.trainer{'\n'}uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload
              </pre>
            </div>

            {/* Step 3: Start Vite Frontend & Run Tests */}
            <div className="p-4 rounded bg-slate-950 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200 font-mono">
                  3. Start React Dashboard (Port 3000) &amp; Run Pytest Suite
                </span>
                <button
                  onClick={() =>
                    copyToClipboard(
                      '# Terminal 2 (Frontend):\nnpm run dev\n\n# Run automated tests:\npytest tests/ -v',
                      'frontend-test-step'
                    )
                  }
                  className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300 font-mono"
                >
                  {copiedId === 'frontend-test-step' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'frontend-test-step' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 bg-slate-900 rounded text-cyan-300 font-mono text-xs overflow-x-auto">
                # Terminal 2 (Frontend):{'\n'}npm run dev{'\n\n'}# Automated Test Suite:{'\n'}pytest tests/ -v
              </pre>
            </div>

            {/* Step 4: Optional Kafka Streaming */}
            <div className="p-4 rounded bg-slate-950 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-200 font-mono">
                  4. Optional: Start Kafka Broker, Consumer &amp; Producer
                </span>
                <button
                  onClick={() =>
                    copyToClipboard(
                      'docker-compose up -d zookeeper kafka\npython3 streaming/consumer.py\npython3 streaming/producer.py --rate 5',
                      'kafka-run-step'
                    )
                  }
                  className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300 font-mono"
                >
                  {copiedId === 'kafka-run-step' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedId === 'kafka-run-step' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 bg-slate-900 rounded text-cyan-300 font-mono text-xs overflow-x-auto">
                docker-compose up -d zookeeper kafka{'\n'}python3 streaming/consumer.py{'\n'}python3 streaming/producer.py --rate 5
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* 2. Python FastAPI Code */}
      {activeSection === 'FASTAPI_CODE' && (
        <div className="space-y-4">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-cyan-400 font-mono">
                backend/ml/inference.py (Trained Joblib Pre-Auth Inference — Fail-Closed 503)
              </span>
              <span className="text-[11px] text-slate-500 font-mono">Python 3.11+</span>
            </div>
            <pre className="p-4 bg-slate-950 border border-slate-800 rounded text-slate-300 font-mono text-xs overflow-x-auto max-h-96">
{`# Pre-Auth Feature Ordering (zero post-settlement leakage, zero target columns)
PRE_AUTH_FEATURE_NAMES = [
    "amount", "log_amount", "oldbalanceOrg", "oldbalanceDest",
    "orig_amount_to_balance_ratio", "expected_remaining_orig",
    "would_drain_origin", "is_dest_zero_pre_tx", "is_high_risk_type",
    "is_transfer", "is_cash_out", "is_payment", "is_debit", "hour_of_day"
]

# Inference Stage (backend/ml/inference.py)
x_scaled = self.preprocessor.transform(x_raw)
gbdt_prob = float(self.gbdt_model.predict_proba(x_scaled)[0, 1])

# Unsupervised Isolation Forest path depth anomaly -> calibrated probability
raw_if_anomaly = float(-self.isolation_forest.decision_function(x_scaled)[0])
iforest_prob = float(self.iforest_calibrator.predict_proba([[raw_if_anomaly]])[0, 1])

# Supervised Random Forest comparison baseline
rf_prob = float(self.baseline_rf_model.predict_proba(x_scaled)[0, 1])

# Centralized Ensemble & Separate Policy Guardrails (backend/ml/scoring.py)
ensemble_score = config.gbdt_weight * gbdt_prob + config.iforest_weight * iforest_prob
# Missing or corrupted .joblib artifacts raise ModelUnavailableError -> HTTP 503!`}
            </pre>
          </div>
        </div>
      )}

      {/* 3. Kafka Code */}
      {activeSection === 'KAFKA_CODE' && (
        <div className="space-y-4">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-cyan-400 font-mono">
                streaming/consumer.py (Manual Commit + DB Idempotency + Shared ML Pipeline + DLQ)
              </span>
              <span className="text-[11px] text-slate-500 font-mono">Apache Kafka</span>
            </div>
            <pre className="p-4 bg-slate-950 border border-slate-800 rounded text-slate-300 font-mono text-xs overflow-x-auto max-h-96">
{`consumer = KafkaConsumer(
    in_topic,
    bootstrap_servers=[broker_addr],
    auto_offset_reset="latest",
    enable_auto_commit=False,  # Commit ONLY after DB commit or DLQ handoff
    group_id="fraudguard-scoring-workers",
    value_deserializer=lambda m: m,
)

for msg in consumer:
    with SessionLocal() as db:
        # Reuses backend.services.transaction_service.process_and_persist_transaction:
        # 1. Pydantic schema validation + fallback idempotency key
        # 2. Same trained GBDT + calibrated Isolation Forest + RF baseline
        # 3. Persistent DB-backed idempotency & atomic alert/customer writes
        # 4. Exponential backoff retries + DeadLetterMessageModel / DLQ topic
        process_message_payload(
            raw_value=msg.value,
            db=db,
            registry=registry,
            dlq_producer=dlq_producer,
            dlq_topic=out_dlq_topic,
            topic=msg.topic,
            partition=msg.partition,
            offset=msg.offset,
        )
    consumer.commit()`}
            </pre>
          </div>
        </div>
      )}

      {/* 4. Docker */}
      {activeSection === 'DOCKER' && (
        <div className="space-y-4">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-cyan-400 font-mono">
                docker-compose.yml (Distributed Multi-Service Topology)
              </span>
              <span className="text-[11px] text-slate-500 font-mono">Zookeeper + Kafka + Backend</span>
            </div>
            <pre className="p-4 bg-slate-950 border border-slate-800 rounded text-slate-300 font-mono text-xs overflow-x-auto max-h-96">
{`version: '3.8'

services:
  zookeeper:
    image: confluentinc/cp-zookeeper:7.5.0
    container_name: fraudguard-zookeeper
    environment:
      ZOOKEEPER_CLIENT_PORT: 2181
      ZOOKEEPER_TICK_TIME: 2000
    ports:
      - "2181:2181"

  kafka:
    image: confluentinc/cp-kafka:7.5.0
    container_name: fraudguard-kafka
    depends_on:
      - zookeeper
    ports:
      - "9092:9092"
    environment:
      KAFKA_BROKER_ID: 1
      KAFKA_ZOOKEEPER_CONNECT: zookeeper:2181
      KAFKA_ADVERTISED_LISTENERS: PLAINTEXT://localhost:9092
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: 1

  fastapi-backend:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: fraudguard-backend
    ports:
      - "8000:8000"
    depends_on:
      - kafka
    environment:
      KAFKA_BOOTSTRAP_SERVERS: kafka:9092
      DATABASE_URL: sqlite:///app/database/fraud_detection.db
`}
            </pre>
          </div>
        </div>
      )}

      {/* 5. Academic Docs */}
      {activeSection === 'ACADEMIC_DOCS' && (
        <div className="space-y-4">
          <div className="p-5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-4">
            <div className="text-xs font-semibold text-cyan-400 uppercase tracking-wider font-mono">
              Academic Submission Documentation Index
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
              <a
                href="/FRAUDGUARD_AI_Presentation.pdf"
                download="FRAUDGUARD_AI_Presentation.pdf"
                className="col-span-full p-4 rounded-lg bg-gradient-to-r from-cyan-950/60 to-slate-950 border border-cyan-500/40 hover:border-cyan-400 transition-all flex items-center justify-between group"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded text-[10px] bg-cyan-500/20 text-cyan-300 font-bold">PDF SLIDES</span>
                    <span className="text-slate-100 font-bold text-sm">FRAUDGUARD_AI_Presentation.pdf (12 Slides)</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 font-sans">
                    Complete 12-slide widescreen presentation deck with zero watermarks, sub-millisecond benchmark tables, dual-engine ML formulas, and enterprise cloud topology.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-cyan-500 text-slate-950 font-bold text-xs group-hover:bg-cyan-400 transition-colors shrink-0">
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </div>
              </a>
              <div className="p-3 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-200 font-bold">1. README.md</div>
                <div className="text-[11px] text-slate-400 mt-1">Full project overview, tech stack and architecture.</div>
              </div>
              <div className="p-3 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-200 font-bold">2. docs/ARCHITECTURE.md</div>
                <div className="text-[11px] text-slate-400 mt-1">End-to-end data flow diagrams and streaming topology.</div>
              </div>
              <div className="p-3 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-200 font-bold">3. docs/DATASET.md</div>
                <div className="text-[11px] text-slate-400 mt-1">PaySim dataset schema, distributions, and Kaggle origin.</div>
              </div>
              <div className="p-3 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-200 font-bold">4. docs/ML_METHODOLOGY.md</div>
                <div className="text-[11px] text-slate-400 mt-1">Isolation Forest, GBDT, class weighting and zero-leakage splits.</div>
              </div>
              <div className="p-3 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-200 font-bold">5. docs/API_DOCUMENTATION.md</div>
                <div className="text-[11px] text-slate-400 mt-1">FastAPI endpoint specs, request/response models and error states.</div>
              </div>
              <div className="p-3 rounded bg-slate-950 border border-slate-800">
                <div className="text-slate-200 font-bold">6. reports/LATENCY_ANALYSIS_REPORT.md</div>
                <div className="text-[11px] text-slate-400 mt-1">Monotonic benchmark analysis, percentiles, and hardware SLAs.</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
