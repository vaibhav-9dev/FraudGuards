# FRAUDGUARD AI: Real-Time Payment Fraud Detection System

A real-time financial transaction monitoring and investigation platform designed to detect fraudulent payments, isolate anomalous transfer patterns, and provide auditable triage workflows across FastAPI, Apache Kafka, and React.

Built with a dual machine learning engine (**GradientBoostingClassifier** + calibrated **IsolationForest**), a genuine **RandomForestClassifier** comparison baseline, `time.perf_counter()` stage-level latency telemetry, Apache Kafka streaming with manual commits (`enable_auto_commit=False`), exponential-backoff retries, Dead-Letter Queues (`DeadLetterMessageModel` + Kafka DLQ), persistent database-backed idempotency, SQLAlchemy PostgreSQL/SQLite persistence, SIU case management, and a React/Tailwind operator console wired to the FastAPI backend.

---

## 1. Architecture & Integrity Guarantees

- **Real Trained ML Inference (Fail-Closed)**:
  - Models are trained reproducibly (`seed=42`) via `python3 -m backend.ml.trainer` and persisted in `backend/models/`:
    - `preprocessor.joblib` (`SimpleImputer(strategy="median")` + `StandardScaler`)
    - `gbdt_model.joblib` (`GradientBoostingClassifier`)
    - `isolation_forest.joblib` (`IsolationForest`)
    - `iforest_calibrator.joblib` (`StandardScaler` + `LogisticRegression` calibrating `-decision_function` anomaly scores)
    - `baseline_rf_model.joblib` (`RandomForestClassifier` baseline)
    - `model_metadata.json` & `evaluation_report.json`
  - If any artifact is missing or corrupted, `/health` and `/api/predict` fail closed with HTTP `503` (`ModelUnavailableError`)—never falling back to hardcoded logistic formulas.
- **Temporal Validity & Zero Target Leakage**:
  - Pre-authorization ML inference uses strictly `PRE_AUTH_FEATURE_NAMES` (14 features derived from `step`, `type`, `amount`, `oldbalanceOrg`, and `oldbalanceDest`).
  - Post-settlement balances (`newbalanceOrig`, `newbalanceDest`) and target labels (`isFraud`, `isFlaggedFraud`) are excluded from ML inputs. When post-settlement fields are provided, a separate `post_settlement_audit` block is computed for investigation review.
- **Centralized Ensemble & Separate Policy Rules**:
  - Single source of truth in `backend/core/config.py` (`gbdt_weight=0.70`, `iforest_weight=0.30`, `flag_threshold=0.45`, `block_threshold=0.75`), synced across REST API, Kafka consumer, and the Settings UI (`PUT /api/config`).
  - Policy guardrails (`HIGH_VALUE_TRANSFER`, `ORIGIN_FULL_DRAIN`, `NEW_DEST_ZERO_BALANCE`) are tracked independently (`triggered_rules`, `rule_override`, `ml_decision`).
- **Local Explainability**:
  - `backend/ml/explainability.py` computes single-feature median ablation (`LOCAL_ABLATION_AND_ZSCORE`) on the trained GBDT model plus standardized deviation z-scores.
- **Honest Dataset & Evaluation Reporting**:
  - Models are trained and evaluated using a chronological 3-way split (`train / validation / test`) on `data/paysim/paysim_sample.csv` (91 rows across PaySim steps `1–744`) with validation PR-F1 threshold selection.
  - Because `paysim_sample.csv` is a compact sample (and not live production banking traffic), evaluation views display sample sizes and mark dataset provenance (`SIMULATED_REPLAY` vs `API` vs `KAFKA`).
- **Persistent Idempotency & Concurrency Safety**:
  - `idempotency_key` is enforced via unique DB constraints and atomic `IntegrityError` recovery inside `backend/services/transaction_service.py`, shared identically by FastAPI REST routes and the Kafka consumer.

---

## 2. Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Custom SVG Charts |
| **Backend API** | Python 3.11+, FastAPI, Pydantic v2, Uvicorn, SQLAlchemy (PostgreSQL / SQLite), PBKDF2 + HMAC-SHA256 auth |
| **Machine Learning** | Scikit-Learn (`GradientBoostingClassifier`, `IsolationForest`, `RandomForestClassifier`, `StandardScaler`), NumPy, Pandas, Joblib |
| **Streaming** | Apache Kafka (`enable_auto_commit=False`), Zookeeper, `DeadLetterMessageModel` + DLQ topic |
| **Infrastructure** | Docker, Docker Compose, Vercel Services (`vercel.json`) |
| **Testing** | Pytest (`tests/test_ml.py`, `tests/test_api.py`, `tests/test_streaming.py`), TypeScript (`tsc --noEmit`) |

---

## 3. Local Setup & Quickstart (From Repository Root)

### Step 1: Install Backend & Frontend Dependencies
```bash
python3 -m venv venv
source venv/bin/activate
pip install -r backend/requirements.txt
npm install
```

### Step 2: Train ML Models & Verify Evaluation Artifacts
```bash
python3 -m backend.ml.trainer
```
This writes trained `.joblib` artifacts plus `model_metadata.json` and `evaluation_report.json` into `backend/models/`.

### Step 3: Start FastAPI Backend (Port 8000) & React UI (Port 3000)
```bash
# Terminal 1: FastAPI API
uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload

# Terminal 2: Vite Frontend (proxies /api/* -> http://127.0.0.1:8000)
npm run dev
```
Open `http://localhost:3000`. In **Dataset Ingestion Hub**, load a CSV/JSON file or sample preset, then use **Live Monitoring** (`Start Stream`) or **Inject Tx** to score transactions through `/api/predict`.

### Optional: Apache Kafka Streaming
```bash
docker-compose up -d postgres zookeeper kafka
python3 streaming/consumer.py
python3 streaming/producer.py --rate 5
```

---

## 4. Running Automated Tests & Build Checks

```bash
# Backend ML, API (isolated temporary SQLite DB), and Kafka consumer/DLQ tests
pytest tests/ -v

# Frontend TypeScript check & production build
npm run lint
npm run build
```

---

## 5. Vercel Multi-Service Deployment (`vercel.json`)

`vercel.json` defines two Vercel services:
- `app` (`root: "."`, `framework: "vite"`) — catch-all `/(.*)`
- `backend` (`root: "backend"`, `framework: "fastapi"`) — API routes `/api/(.*)`

Important production notes:
- Set `DATABASE_URL` to a persistent managed PostgreSQL instance (`postgresql://...`). Without `DATABASE_URL`, serverless deployments fall back to ephemeral `/tmp/fraud_database.db` storage which resets across cold starts.
- Set `JWT_SECRET` (32+ random bytes) and optionally `REQUIRE_AUTH=true` in Vercel Project Environment Variables.
- Test both services locally with `vercel dev`.

---

## 6. Repository Layout

```
.
├── backend/
│   ├── api/routes.py               # FastAPI endpoints (/api/predict, /transactions, /alerts, /cases, /config, /models/evaluation)
│   ├── core/config.py              # Centralized EnsembleConfig & AppSettings
│   ├── core/security.py            # PBKDF2 password hashing, HMAC-SHA256 bearer tokens, RBAC dependencies
│   ├── database/database.py        # SQLAlchemy engine & additive schema migration helper
│   ├── database/models.py          # Transaction, Alert, Customer, Case, Audit, SystemConfig, User, DeadLetterMessage ORM models
│   ├── ml/feature_engineering.py   # Temporal-safe PRE_AUTH_FEATURE_NAMES & post-settlement audit extractor
│   ├── ml/inference.py             # Fail-closed Joblib artifact loader & inference pipeline
│   ├── ml/explainability.py        # Local single-feature median ablation & z-score explainer
│   ├── ml/scoring.py               # Centralized ensemble weights & separate policy rules
│   ├── ml/trainer.py               # Reproducible chronological 3-way training & evaluation pipeline
│   ├── models/                     # Persisted .joblib artifacts, model_metadata.json, evaluation_report.json
│   ├── schemas/transaction.py      # Strict Pydantic v2 validation schemas
│   ├── services/transaction_service.py # Atomic concurrency-safe scoring, idempotency, alerts, customers
│   └── main.py                     # FastAPI entrypoint, SSRF-hardened /api/fetch-dataset, rate limits, CORS
├── streaming/
│   ├── consumer.py                 # Kafka consumer (manual commit, DB idempotency, backoff retries, DLQ)
│   ├── producer.py                 # PaySim CSV / stream Kafka producer
│   └── transaction_generator.py    # Synthetic transaction stream generator
├── src/
│   ├── components/                 # Layout, Modals, Common Charts & Metric Cards
│   ├── pages/                      # Surveillance, Ledger, Alerts, Customers, Cases, Analytics, Health, Settings, Docs
│   ├── services/                   # apiClient, storage, streamSimulator, datasetService, mlEngine (input validator)
│   └── types/                      # Strict TypeScript interfaces aligned with FastAPI schemas
├── tests/
│   ├── test_ml.py                  # Leakage prevention, chronological split, missing/corrupt artifact handling, explainability
│   ├── test_api.py                 # Isolated DB API tests, validation, concurrency idempotency, RBAC, 503 fail-closed
│   └── test_streaming.py           # Kafka consumer score parity, idempotency skip, poison payload & failure DLQ tests
├── data/paysim/paysim_sample.csv   # Benchmark sample dataset
├── docker-compose.yml              # Postgres, Zookeeper, Kafka, FastAPI, Frontend
├── Dockerfile                      # Python 3.11 FastAPI backend image
└── vercel.json                     # Vercel multi-service configuration
```
