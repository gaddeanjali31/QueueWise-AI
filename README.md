# QueueWise AI

An AI-assisted appointment and queue management system for hospitals/clinics: patients book appointments, check in, and track their live queue position and estimated wait time; admins run the day's queue and manage hospitals/doctors; a small machine-learning service predicts wait times from historical data.

## Problem Statement

Walk-in and appointment queues at hospitals and clinics are usually opaque: patients don't know how long they'll actually wait, front-desk staff track queues manually, and nobody has visibility into which time slots or doctors are typically overcrowded. This leads to overcrowded waiting rooms, frustrated patients, and no data-driven way to plan staffing or booking slots.

## Solution

QueueWise AI gives patients a live, self-service view of their queue position and estimated wait, lets admins manage the day's queue from one screen, and uses real historical appointment data (via a small regression model) to predict wait times instead of relying purely on guesswork.

## Key Features

- Patient registration/login (JWT-based auth)
- Hospital and doctor directory
- Appointment booking, check-in, and cancellation
- Live queue position and estimated wait time, recalculated on every relevant queue event
- Admin dashboard: manage hospitals/doctors, run the day's queue (start/complete/no-show consultations)
- Analytics dashboard (booking volume, completion/no-show rates, crowd levels)
- Wait-time prediction for a chosen slot: the backend asks a standalone ML microservice (real linear regression) first and automatically falls back to a built-in heuristic if the ML service is unavailable or lacks training data
- In-app notifications for real appointment/queue events (booked, check-in available, checked in, queue position changed, wait time changed, next-in-line, completed, cancelled, no-show), with anti-spam de-duplication

## User Workflow

1. Register / log in.
2. Browse hospitals and doctors, pick a slot, and book an appointment.
3. On the day of the appointment, check in (a "check-in available" notification is sent once the day arrives).
4. Track live queue position and estimated wait on the Dashboard / "My Queue" page.
5. Get notified as position/wait time changes significantly, and when next in line.
6. Get notified when the consultation is completed (or if cancelled / marked no-show).

## Admin Workflow

1. Log in with an admin account.
2. Create/manage hospitals and doctors.
3. Open the live admin queue for today.
4. Start a consultation for a checked-in patient, then mark it complete (or mark a patient no-show).
5. Review analytics for booking volume, completion/no-show rates, and crowd levels.

## Architecture

Three independent Node.js services, each with its own `package.json`, sharing one MongoDB database:

```mermaid
flowchart LR
    subgraph Client
        FE["Frontend (React + Vite)\nport 5173"]
    end

    subgraph Servers
        BE["Backend API (Express)\nport 5000"]
        AI["AI Service (Express)\nport 5001\nstandalone microservice"]
    end

    DB[(MongoDB)]

    FE -- "REST /api/*" --> BE
    BE -- "reads/writes" --> DB
    BE -- "GET /predict/wait-time (2s timeout, heuristic fallback)" --> AI
    AI -- "reads (read-only)" --> DB
```

Notes:
- The frontend talks only to the backend (via Vite's dev proxy, or same-origin in production) and never calls the AI service directly. `GET /api/analytics/slot` calls the AI service server-side (`AI_SERVICE_URL`), uses its result only when it came from the regression model, and otherwise uses the backend's own heuristic.
- The AI service degrades gracefully: if MongoDB is unreachable, or there isn't enough history to train on, it returns a heuristic estimate instead of failing.

## Technologies

- **Frontend:** React 19, Vite 8, React Router
- **Backend:** Node.js, Express 5, Mongoose 9
- **AI Service:** Node.js, Express 5, Mongoose 9, a hand-implemented linear regression (no external ML library)
- **Database:** MongoDB
- **Auth:** JSON Web Tokens (jsonwebtoken), bcrypt password hashing
- **Testing:** Node.js's built-in test runner (`node:test`) - no external test framework dependency

## MongoDB Models

| Model | Key fields |
|---|---|
| **User** | name, email, password (hashed), role (`user` \| `admin`) |
| **Hospital** | name, address, city, phone, departments[], isActive |
| **Doctor** | name, specialization, hospital (ref), consultationDuration (min), isActive |
| **Appointment** | user (ref), hospital (ref), doctor (ref), appointmentDate, status (`booked`\|`checked-in`\|`in-progress`\|`completed`\|`cancelled`\|`no-show`), queueNumber, peopleAhead, estimatedWaitTime, actualWaitTime, serviceDuration, checkInTime, consultationStartTime, consultationEndTime |
| **Notification** | user (ref), appointment (ref), type (enum - see below), title, message, channel (`in-app`\|`email`), read |

Notification `type` values: `appointment_booked`, `check_in_available`, `checked_in`, `queue_position_changed`, `estimated_wait_changed`, `consultation_approaching`, `appointment_completed`, `appointment_cancelled`, `no_show`.

## Backend APIs

All routes are prefixed with `/api`. JWT auth via `Authorization: Bearer <token>`; `admin`-marked routes additionally require an admin account.

| Method | Route | Auth | Description |
|---|---|---|---|
| POST | `/auth/register` | - | Register a new user |
| POST | `/auth/login` | - | Log in, returns a JWT |
| GET | `/hospitals` | - | List hospitals |
| POST | `/hospitals` | admin | Create a hospital |
| GET | `/doctors` | - | List doctors |
| GET | `/doctors/hospital/:hospitalId` | - | List doctors at a hospital |
| POST | `/doctors` | admin | Create a doctor |
| POST | `/appointments` | user | Book an appointment |
| GET | `/appointments/my-appointments` | user | List the caller's own appointments (also triggers "check-in available" notifications for today's booked appointments) |
| GET | `/appointments/my-queue` | user | The caller's active (checked-in/in-progress) appointments |
| PUT | `/appointments/:id/check-in` | user (owner) | Check in for a booked appointment. Allowed from the scheduled time (never earlier) until the grace window after it ends; an early attempt returns 400 with the appointment time and changes nothing |
| GET | `/appointments/doctor/queue` | doctor | The doctor's own active queue for today |
| GET | `/appointments/doctor/history` | doctor | The doctor's own completed / cancelled / no-show appointments |
| GET | `/appointments/doctor/stats` | doctor | Counts for the doctor's own dashboard: active, missed, today's, plus the 5 most recent missed (patient name and time only) |
| PUT | `/appointments/:id/cancel` | user (owner) | Cancel a booked/checked-in appointment |
| GET | `/appointments/admin/queue` | admin | Today's full live queue |
| PUT | `/appointments/:id/start` | admin | Start a checked-in patient's consultation |
| PUT | `/appointments/:id/complete` | admin | Complete an in-progress consultation |
| PUT | `/appointments/:id/no-show` | admin | Mark a booked/checked-in appointment as no-show |
| GET | `/analytics` | - | Aggregate stats (bookings, completion/no-show rates, crowd levels) |
| GET | `/analytics/slot?doctor=&date=&time=` | - | Wait-time estimate for a slot (used by the booking page). Tries the AI service first; response includes `predictionSource` (`"ml"` or `"fallback"`) and, only for `"ml"`, the model's real `mlR2` |
| GET | `/notifications` | user, doctor | The caller's own notifications (for the role they are acting in), newest first |
| GET | `/notifications/unread-count` | user, doctor | Unread count for the caller's own notifications |
| PUT | `/notifications/read-all` | user | Mark all of the caller's notifications as read |
| PUT | `/notifications/:id/read` | user (owner) | Mark one notification as read |

**AI service** (separate process, its own base URL - see below):

| Method | Route | Description |
|---|---|---|
| GET | `/health` | Service + DB connectivity status |
| GET | `/predict/wait-time?doctor=&peopleAhead=&hour=&dayOfWeek=` | Predicted wait time in minutes (regression, or heuristic fallback) |
| GET | `/predict/crowd?expectedQueueSize=` | Crowd level classification (`Low`\|`Medium`\|`High`) |

## AI/ML Architecture

The AI service (`ai-service/`) is a small, standalone Express microservice, independent from the main backend, that predicts patient wait time from real historical appointment data.

### ML Algorithm

Multiple linear regression, trained with the closed-form **normal equation** (`beta = (XᵀX)⁻¹ Xᵀy`), implemented from scratch in plain JavaScript (`ai-service/src/regression.js`) - no external ML library. A small ridge term is added to the diagonal to keep the matrix invertible with small/collinear samples. This keeps the whole model auditable and testable without any network access.

### Input Features

For each historical **completed** appointment used as a training example:

- `hourOfDay` - hour of check-in (0-23)
- `dayOfWeek` - day of check-in (0-6)
- `peopleAhead` - how many people were ahead of that patient at check-in

Target: `actualWaitTime` (minutes from check-in to consultation start).

### Prediction Flow

1. Request comes in with `peopleAhead` (required) and optionally `doctor`, `hour`, `dayOfWeek` (defaults to the current time).
2. The service loads completed appointments (optionally scoped to one doctor) - but **only if MongoDB is currently connected**; if not, it treats history as empty rather than hanging the request.
3. If there are at least 8 usable historical samples, it trains the regression model on them and predicts; the response includes an R² value so callers can see the fit quality.
4. Otherwise, it falls back to a heuristic (see below).

### Fallback Mechanism

If there isn't enough history (fewer than 8 usable samples) - or MongoDB is unreachable - the service returns `peopleAhead * averageServiceDuration`, where `averageServiceDuration` comes from whatever historical service durations are available, defaulting to 10 minutes if there are none at all. The response's `method` field (`"linear-regression"` vs `"heuristic-average"`) always tells the caller which path was used - nothing is silently faked as a "prediction."

This internal heuristic is separate from the backend's own fallback. When the AI service reports `method: "heuristic-average"`, the backend does **not** treat it as an ML result: `/api/analytics/slot` discards it and uses its own heuristic (`peopleBefore * average historical service time`), reporting `predictionSource: "fallback"`. The same happens if the AI service is unreachable, times out (2s), returns a non-2xx status, or returns an invalid or negative number.

## Installation

Prerequisites: Node.js 18+ (Node 22 recommended - the test suites use the built-in `node:test` runner), and a MongoDB instance (local or hosted).

```bash
git clone <your-repo-url>
cd QueueWise-AI

cd backend && npm install && cd ..
cd ai-service && npm install && cd ..
cd frontend && npm install && cd ..
```

## Environment Variables

Copy each `.env.example` to `.env` and fill in real values (never commit real `.env` files):

```bash
cp backend/.env.example backend/.env
cp ai-service/.env.example ai-service/.env
```

**`backend/.env`**

| Variable | Required | Description |
|---|---|---|
| `PORT` | no (defaults 5000) | Backend port |
| `MONGO_URI` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Secret used to sign JWTs |
| `AI_SERVICE_URL` | no (defaults `http://localhost:5001`) | Base URL of the AI service, used by `/api/analytics/slot` |
| `CHECK_IN_GRACE_MINUTES` | no (defaults 30) | Minutes after the appointment time during which a patient can still check in. After this a never-checked-in booking counts as missed (no-show). |
| `MISSED_NOTIFICATION_WINDOW_HOURS` | no (defaults 24) | Doctors are only notified about missed appointments scheduled within this window |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | no | Only needed if you want notifications also sent by email. If unset, notifications remain fully functional as in-app only. |

**`ai-service/.env`**

| Variable | Required | Description |
|---|---|---|
| `PORT` | no (defaults 5001) | AI service port |
| `MONGO_URI` | no | Same database as the backend. If unreachable, predictions fall back to the heuristic automatically. |

The frontend has no required environment variables - `vite.config.js` proxies `/api` to `http://localhost:5000` in dev.

## Running Locally

Start MongoDB first (e.g. `mongod` locally, or point `MONGO_URI` at a hosted cluster), then in three separate terminals:

```bash
# Terminal 1 - backend API
cd backend
npm run dev        # or: npm start

# Terminal 2 - AI prediction service
cd ai-service
npm run dev        # or: npm start

# Terminal 3 - frontend
cd frontend
npm run dev
```

- Frontend: http://localhost:5173
- Backend API: http://localhost:5000
- AI service: http://localhost:5001

### Frontend commands
```bash
npm run dev       # dev server with HMR
npm run build     # production build (dist/)
npm run preview   # preview a production build
npm run lint      # ESLint
```

### Backend commands
```bash
npm run dev       # node --watch server.js
npm start         # node server.js
npm test          # node --test (runs backend/test/*.test.js)
```

### AI-service commands
```bash
npm run dev       # node --watch server.js
npm start         # node server.js
npm test          # node --test (runs ai-service/test/*.test.js)
```

## Testing

Both `backend` and `ai-service` use Node's built-in test runner (`node:test`) - no external test framework is required.

```bash
cd backend && npm test
cd ai-service && npm test
cd frontend && npm test      # renders the real pages with react-dom/server; no browser needed
```

What's covered:
- **Models** - Mongoose schema validation (required fields, enums, defaults) via `validateSync`, no live DB needed.
- **Auth middleware** - JWT verification and admin-guard logic with mocked requests.
- **Notification service** - message templating, duplicate-prevention (both the short time-window and the "once ever" mode used for check-in-available), and the optional email channel (tested via a fake/injected transporter - no real SMTP needed).
- **Queue notification rules** - the pure decision logic for when a position/wait-time change is "significant" enough to notify about, and the genuine (not invented) consultation-overrun detection.
- **ML integration** - the backend's ML client (validation, timeout, error handling) and `GET /api/analytics/slot` end to end against a fake local AI service, covering the ML-used, unreachable, insufficient-data and timeout cases (Mongo is mocked, so no live DB is needed).
- **AI regression/predictor** - the regression math itself (recovers known linear relationships, correct R²), and the predictor's heuristic-vs-regression fallback logic.

What requires a live MongoDB and is **not** run by the automated suite (verify manually - see below):
- End-to-end HTTP flows (register → login → book → check-in → admin start/complete, etc.)
- Real duplicate-appointment / real queue recalculation against live data

## Future Improvements

- Route crowd-level prediction through the AI service as well (only wait time is ML-backed today).
- Add end-to-end tests against a real (or in-memory) MongoDB instance.
- Add a scheduled/cron job for reminders that don't depend on the user polling (e.g. "your appointment is tomorrow"), while still avoiding WebSockets per current design constraints.
- Add pagination to `/notifications` and `/appointments/my-appointments` for users with long histories.
