# Changelog

All notable changes to the MixModel project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Fixed - Output trustworthiness (the numbers users see)
- **Actual-vs-Predicted and MAPE were not real.** The decomposition forced
  `predicted = base + channels`, which equals `actual` by construction — so the
  fit chart showed two identical lines and MAPE was ~0 on every run. Predictions
  now come from the posterior-predictive mean, and MAPE is measured against it,
  so both reflect genuine model error. (`engine/pymc_engine.py`)
- **Saturation % was a placeholder** (mean ÷ peak weekly contribution, i.e. a
  function of spend variability, not the saturation curve). It now derives from
  each channel's real fitted response curve — how much the marginal return has
  decayed at current spend. This drives the "increase/reduce spend"
  recommendations. (`engine/curves.py`, `engine/pymc_engine.py`)
- **Response curves were a hand-rolled `1 − e^−ratio` shape, identical for every
  channel**, and the budget optimizer optimized over them. Curves are now built
  from the fitted model via pymc-marketing's
  `get_channel_contributions_forward_pass_grid` (real adstock + saturation).
- **MAPE in the AI summary was printed ~100× too small** (a fraction formatted
  as a percent). (`services/summary_generator.py`)
- **Weibull mean lag** reported `scale` instead of the Weibull mean
  `scale · Γ(1 + 1/shape)`. (`engine/pymc_engine.py`)

### Changed - Clarity for non-technical users
- The Executive **AI Summary** now renders its Markdown (headings, bold, lists)
  instead of showing literal `##`/`**` as one run-on paragraph. New dependency-free
  `MarkdownLite` renderer. (`components/shared/MarkdownLite.tsx`)
- Added plain-language **glossary tooltips** (`InfoTooltip` + `lib/glossary.ts`)
  on ROAS, Saturation, Adstock, Base Sales, Model Confidence, R², MAPE, R-hat,
  ESS, Divergences, HDI and Response Curves across all three result views.
- Adstock copy reworded from the misleading "effects last ~X weeks" to accurate
  carryover phrasing.

### Added - Honest degradation
- **Model Confidence** in the Executive view is now capped to "Not reliable"
  when the sampler didn't converge (R-hat > 1.1 or divergences), so a high R²
  can't mask an unreliable fit.
- The Results page warning banner now also fires on poor convergence, and the
  engine surfaces non-fatal `extraction_warnings` (e.g. response curves or the
  posterior predictive unavailable) so a degraded report is never mistaken for a
  clean one.

### Tests
- New deterministic unit tests (no PyMC required): `tests/unit/test_curves.py`
  (response-curve assembly, slope-based saturation %, MAPE) and
  `tests/unit/test_engine_decomposition.py` (predicted = posterior-predictive
  mean, not the reconstruction). Frontend: `MarkdownLite` and `InfoTooltip`/glossary.
- The slow PyMC integration test now asserts predicted ≠ actual, MAPE in (0, 1),
  saturation % in [0, 1], and monotonic response curves — locking these fixes in
  on machines where pymc-marketing is installed.

### Fixed - Live engine gate (validated against a real Bayesian fit)
- **Posterior predictive was silently broken on pymc-marketing 0.10.** The engine
  called `sample_posterior_predictive()` with no arguments and parsed the result
  as an InferenceData group. In 0.10 the method *requires* `X_pred` and returns an
  xarray **Dataset** (whose `.values` is the dict method, not the array) — so the
  call raised, fell back to the additive reconstruction, and re-created the exact
  `predicted == actual` fake-fit bug. Now passes `X_pred` and normalises the
  Dataset → DataArray with a unit-tested date-axis reduction. This was only
  caught by actually running a fit. (`engine/pymc_engine.py`, `engine/validation.py`)
- **Lift-test calibration required the model graph to exist.** `add_lift_test_measurements`
  raised "model has not been built yet" because constructing `MMM(...)` doesn't
  build the PyMC graph (fit does, lazily). `apply_lift_tests` now calls
  `build_model(X, y)` first; `fit` reuses it, so the lift likelihood survives to
  sampling. (`engine/pymc_engine.py`)
- **R² was always 0.** `arviz.r2_score` needs a `posterior_predictive` group the
  MMM trace doesn't carry at extraction time, so it raised and the code fell back
  to `0.0` — meaning the Executive "Model Confidence" read as unreliable on every
  run. R² is now computed directly from actual vs the posterior-predictive mean.
  (`engine/curves.py::r_squared`, `engine/pymc_engine.py`)
- **Adstock α and saturation params were the unconstrained transforms.** PyMC
  stores both the constrained `adstock_alpha` (∈[0,1]) and its
  `adstock_alpha_logodds__` transform; the substring match grabbed the transform
  first, so α came out negative (e.g. −1.27) and the adstock decay curves
  oscillated. Extraction now ignores `*__` transformed variables and prefers an
  exact name match — α is back in [0,1], decay curves are positive and
  non-increasing, and the carryover/mean-lag copy is correct. (`engine/pymc_engine.py`)
- Added a configurable `nuts_sampler` (e.g. `nutpie`) so the engine can sample on
  a host without a C/C++ compiler — pytensor's Python fallback is ~100× too slow
  to run a real fit. Unset in production (the Linux image has gcc). This is what
  made the live correctness gate runnable (~60s vs ~12min per fit).

### Added - Out-of-sample validation (the real trust metric)
- The model can be **refit on all but the last N weeks and asked to forecast that
  tail**, reporting out-of-sample MAPE alongside in-sample (the overfitting
  signature is a large gap between them) plus an optional chronological
  (expanding-window) cross-validation. Gold-standard validation — a flattering
  in-sample fit means nothing if the model can't forecast. Opt-in via
  `holdout_weeks` / `cross_validate`. (`engine/validation.py`, `engine/pymc_engine.py`)
- New **Out-of-Sample Accuracy** card (Analyst view): OOS-MAPE with strong/
  acceptable/weak status, in-sample comparison, holdout forecast-vs-actual chart
  with a credible band, an overfitting warning, and the CV-fold table. Executive
  **Model Confidence** now folds in the holdout result (a weak holdout caps it; a
  strong one validates it). (`components/results/OutOfSampleCard.tsx`)

### Added - Experiment (lift-test) calibration with time-decay
- Lift / geo-experiment results can be fed in to **anchor a channel's response
  curve to measured causal effect** via pymc-marketing's
  `add_lift_test_measurements`. Marketer-friendly inputs (extra spend, observed
  lift, optional 95% interval / test date) are translated to the
  `(x, delta_x, delta_y, sigma)` the library expects, and **older tests are
  down-weighted** by inflating sigma with an exponential time-decay (configurable
  half-life). Calibrated channels are labelled experimentally validated, not
  correlational. (`engine/calibration.py`, `engine/pymc_engine.py`)
- New **Experiment Calibration** card + `cal` badges on calibrated channels;
  lift-test entry UI in the model config form. (`components/results/CalibrationCard.tsx`,
  `components/model/ModelConfigForm.tsx`)

### Added - Marginal ROAS + what-if scenario simulator
- The engine now derives **marginal ROAS** (the return on the next dollar = slope
  of the fitted response curve at current spend) and **average ROAS** per channel,
  and response curves carry a posterior **credible band**. Acting on average ROAS
  overspends saturated channels — marginal is the decision metric. (`engine/curves.py`)
- New **Marginal vs Average ROAS** chart (Manager view) and a **What-If Scenario
  Simulator**: drag each channel's weekly spend and see predicted revenue with an
  uncertainty band, per-channel marginal ROAS, and the delta vs current — driven
  by the same fitted curves as the optimizer, with extrapolation beyond observed
  spend flagged. New `POST /models/{id}/scenario` endpoint.
  (`services/scenario_simulator.py`, `components/results/ScenarioSimulator.tsx`)
- Response curves are drawn with their uncertainty ribbon in the Manager view.

### Added - Data-readiness score
- A 0–100 **data-readiness score** (graded Ready / Usable / Weak / Not ready)
  scored across history length (nudging toward 104+ weeks), weekly frequency,
  channel count, spend variation, multicollinearity and controls — each with a
  concrete nudge. Surfaced in the validation panel before a run.
  (`services/data_readiness.py`, `components/upload/ValidationPanel.tsx`)

### Tests (expansion)
- New deterministic unit tests: `test_validation.py` (chronological split, CV
  folds, posterior-predictive reduction), `test_calibration.py` (decay weighting,
  lift-test frame), `test_scenario_simulator.py`, `test_data_readiness.py`, plus
  marginal/average ROAS and band-reducer cases in `test_curves.py`. Frontend:
  `ScenarioSimulator` (mocked API) and the OOS / calibration trust cards.
- The slow engine gate now also fits with calibration applied, runs a holdout
  validation, and exercises the scenario simulator end-to-end.

---

## [0.1.0] - 2026-02-10

### Sprint 1-10: MVP Foundation

#### Added - Authentication
- User registration with workspace creation
- JWT-based authentication (15-minute access tokens, 7-day refresh tokens)
- Token refresh endpoint with automatic rotation
- Rate limiting on auth endpoints (5/min login, 10/min refresh)
- `/auth/me` endpoint to fetch current user details

#### Added - Data Upload Pipeline
- Drag-and-drop CSV/Excel file upload (max 50 MB)
- Multi-encoding support (UTF-8, Latin-1, CP1252)
- File sanitization and CSV injection protection
- MinIO/S3 storage integration for raw and processed files
- Preview endpoint (first 10 rows)
- Column auto-detection using heuristics (date, target, media, controls)
- Interactive column mapping UI with drag-and-drop role assignment

#### Added - Data Validation
- Comprehensive validation with three severity levels:
  - **Errors**: Missing columns, parsing failures, negative spend, non-numeric data
  - **Warnings**: High null rates (>20%), low variance, date gaps, spend spikes
  - **Suggestions**: Log-transform recommendations, control variable hints
- Data quality summary (row count, date range, null percentages)
- Validation report stored in JSONB column

#### Added - Bayesian MMM Engine
- Abstract `BaseMMM` interface for pluggable engines
- PyMC-Marketing implementation with:
  - **Adstock models**: Geometric (exponential decay) and Weibull (flexible decay)
  - **Saturation models**: Logistic (s-curve) and Hill (diminishing returns)
  - Configurable priors (beta, gamma, normal distributions)
  - Quick mode (500 samples, 2 chains, ~2-5 min) and Full mode (2000 samples, 4 chains, ~10-30 min)
- Model serialization (pickle) and artifact storage in S3

#### Added - Real-Time Progress Tracking
- Redis pub/sub for progress updates
- Server-Sent Events (SSE) endpoint for streaming progress to frontend
- Progress stages: loading, preparing, tuning, sampling, extracting, done
- Keepalive ping every 15 seconds to prevent connection timeout

#### Added - Results Dashboard
- **Executive View**:
  - Total spend, total revenue, blended ROAS
  - Revenue decomposition pie chart (media vs baseline vs controls)
  - AI-generated recommendations (top 3 insights)
- **Manager View**:
  - ROAS comparison bar chart
  - Saturation curves (spend vs response) for each channel
  - Adstock decay curves (carryover effects)
  - Revenue waterfall chart (channel contributions)
- **Analyst View**:
  - Posterior distributions (mean, std, HDI) for all coefficients
  - Convergence diagnostics (R-hat, ESS bulk/tail)
  - Actual vs predicted plot with 94% HDI bands
  - Residual analysis

#### Added - Budget Optimizer
- Response curve-based budget allocation
- Constrained optimization (min/max per channel)
- Marginal ROAS calculation for each channel
- Predicted revenue and ROAS at optimized allocation

#### Added - Dashboard
- Workspace summary stats (total datasets, model runs, avg ROAS)
- Recent model runs list (last 5)
- Recent datasets list (last 5)
- AI-generated recommendations based on latest completed run

#### Added - Dataset Management
- List all datasets in workspace (sorted by creation date)
- Get dataset details (row count, date range, column mapping, validation status)
- Update column mapping
- Delete dataset (removes S3 files and database record)
- Cascade delete: deleting dataset deletes all associated model runs

#### Added - Model Run Management
- Create model run with configuration (mode, adstock/saturation types, priors)
- List model runs in workspace (sorted by creation date)
- Get model run details (status, progress, results)
- Get model results with Redis caching (1-hour TTL)
- Delete model run (removes S3 artifact and invalidates cache)

#### Added - Infrastructure
- Docker Compose setup with 7 services:
  - PostgreSQL 16 (persistent storage with JSONB)
  - Redis 7 (cache, pub/sub, Celery broker/backend)
  - MinIO (S3-compatible object storage)
  - FastAPI (async API server)
  - Celery Worker (model fitting tasks)
  - Flower (Celery monitoring dashboard)
  - Nginx (production frontend serving)
- Health check endpoint (`/health`) for all dependencies
- Alembic migrations for database schema versioning

### Sprint 11: Deployment Ready

#### Added
- Frontend Dockerfile with multi-stage build (Node.js build → Nginx serving)
- Nginx configuration for SPA routing (try_files fallback) and API proxy
- Environment variable validation on startup

#### Changed
- Auth endpoints now return user data in response (register, login)
- Alembic migration imports fixed for consistent table creation

### Sprint 12: Production Hardening

#### Added - Security
- Content-Security-Policy headers in production mode
- Security headers middleware (X-Content-Type-Options, X-Frame-Options, X-XSS-Protection, HSTS)
- Request ID middleware for distributed tracing

#### Added - Observability
- Sentry integration for both frontend and backend:
  - Unhandled exception capture
  - Performance traces (10% sample rate)
  - Breadcrumb tracking for API calls
- Structured JSON logging in production (`APP_ENV=production`)
- Request logging middleware (method, path, status, duration, request ID)

#### Added - Reliability
- Celery worker health check in `/health` endpoint
- Graceful Celery task timeout handling (30-minute soft timeout)
- Database composite indexes for common queries:
  - `(workspace_id, created_at DESC)` on `model_runs` table
  - `workspace_id` indexes on all tenant tables

#### Added - Testing
- Frontend test suite with 55 tests:
  - **Utils**: formatCurrency, formatPercent, formatDate, cn (Tailwind class merging)
  - **API**: apiClient interceptors, auth endpoints, dataset endpoints
  - **Stores**: authStore, datasetStore, modelStore (Zustand)
- Vitest configuration with happy-dom environment
- Mock service worker (MSW) for API mocking

#### Changed
- Improved error messages in validation checks
- Enhanced logging for CSV injection detection (warn only, don't block)

### Sprint 13: CI/CD & Polish

#### Added - CI/CD
- GitHub Actions workflow with 4 jobs:
  - Backend lint (Ruff) and tests (pytest)
  - Frontend lint (ESLint) and tests (Vitest)
  - Backend Docker build
  - Frontend Docker build
- Workflow triggers: push to main, pull requests, manual dispatch
- Docker layer caching for faster builds

#### Added - Accessibility
- ARIA labels on interactive elements (buttons, inputs, links)
- Keyboard navigation support (Tab, Enter, Escape)
- Focus indicators on all focusable elements
- Semantic HTML (nav, main, section, article)
- Alt text on images and icons

#### Added - Documentation
- `ARCHITECTURE.md`: Technical architecture deep-dive (system overview, backend structure, database schema, auth flow, MMM engine, caching)
- `DEPLOYMENT.md`: Production deployment guide (prerequisites, environment variables, Docker Compose setup, security checklist, scaling, monitoring, troubleshooting)
- `CHANGELOG.md`: Version history with sprint-by-sprint feature breakdown

#### Added - Dependency Management
- Dependabot configuration for automated dependency updates:
  - Weekly checks for npm (frontend)
  - Weekly checks for pip (backend)
  - Weekly checks for Docker base images
  - Weekly checks for GitHub Actions

#### Changed
- Improved README.md with clearer quick start instructions
- Enhanced API documentation with more examples

---

## [Unreleased]

### Planned Features
- Multi-user workspaces with role-based access control
- Dataset versioning and lineage tracking
- Custom prior distributions via UI
- Model comparison (A/B testing)
- Automated reporting (PDF export)
- Slack/email notifications for completed runs
- Advanced budgeting with constraints (spend floors/ceilings, channel grouping)
- Time-varying coefficients for seasonality
- Geo-level modeling (market-level MMM)

---

## Version History

| Version | Date | Description |
|---------|------|-------------|
| 0.1.0 | 2026-02-10 | Initial MVP release with full MMM pipeline |

---

## Contributors

- David Gabor - Lead Developer
- Claude Opus 4.6 - AI Pair Programmer

---

## License

MIT License - See LICENSE file for details
