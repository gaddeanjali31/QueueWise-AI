# QueueWise AI — Intelligent Crowd and Wait Management System

QueueWise AI is an appointment and queue management application for hospitals and clinics. Patients can register, book appointments, check in, and track their queue position and estimated wait. Staff can manage appointments and review queue and booking analytics. A separate Node.js service can predict wait times from historical appointment data.

## Objectives

- Make appointment booking and check-in more accessible to patients.
- Give patients visibility into queue position and estimated wait time.
- Help staff manage daily appointments and monitor crowd levels.
- Use historical appointment data to improve wait-time estimates when enough data is available.

## Features

- Patient registration and JWT-based login.
- Hospital and doctor directory, appointment booking, cancellation, and check-in.
- Live queue position and estimated wait-time updates.
- Admin and doctor views for queue management and appointment lifecycle actions.
- Analytics for bookings, completion/no-show rates, and crowd levels.
- Wait-time predictions from a standalone regression service, with heuristic fallbacks if the service or training data is unavailable.
- In-app appointment and queue notifications.

## Technologies

- **Frontend:** React 19, React Router, Vite 8
- **Backend:** Node.js, Express 5, Mongoose 9
- **AI service:** Node.js, Express 5, Mongoose 9, in-project linear regression implementation
- **Database:** MongoDB
- **Authentication:** JSON Web Tokens (`jsonwebtoken`) and `bcryptjs`
- **Tests:** Node.js built-in test runner (`node:test`)

## Project Structure

```text
.
├── backend/
│   ├── config/          # MongoDB connection
│   ├── middleware/      # Authentication and role checks
│   ├── models/          # Mongoose models
│   ├── routes/          # REST API routes
│   ├── services/        # Queue, timing, notification, and AI client logic
│   ├── test/
│   ├── package.json
│   ├── .env.example
│   └── server.js
├── ai-service/
│   ├── src/             # Prediction logic and appointment model
│   ├── test/
│   ├── package.json
│   ├── .env.example
│   └── server.js
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   └── utils/
│   ├── test/
│   ├── package.json
│   └── vite.config.js
├── .gitignore
└── README.md
```

## Prerequisites

- Node.js **20.19+ (20.x)**, **22.13+ (22.x)**, or **24+**, plus npm. These ranges satisfy the installed Vite and Mongoose versions.
- MongoDB Community Server running locally, or a MongoDB Atlas database.
- Git for cloning. Git is not needed if you use GitHub's **Download ZIP** option.

## Download the Project

Choose one method:

1. **Clone with Git:** `git clone https://github.com/gaddeanjali31/QueueWise-AI.git`, then `cd QueueWise-AI`.
2. **Download ZIP:** visit [the QueueWise AI repository](https://github.com/gaddeanjali31/QueueWise-AI), select **Code → Download ZIP**, extract the archive, and open the extracted directory.

Continue from the project root: the directory containing `backend`, `frontend`, and `ai-service`.

## MongoDB Setup

Install MongoDB Community Server using the installer for your operating system and start the MongoDB service. The default local MongoDB address is `mongodb://127.0.0.1:27017`.

The example configuration uses the `queuewise` database. The backend requires a valid, reachable `MONGO_URI` to start. The AI service uses the same database to read appointment history; it can start without MongoDB and will use heuristic predictions until MongoDB is available. If you use Atlas, set its connection URI in both services and keep database credentials private (URL-encode special characters in the URI as required).

There is no database migration or seed script. Mongoose creates collections as application writes occur. A new database contains no hospitals, doctors, or sample appointments. Registration creates a regular user; this project does not provide a default admin account or an admin bootstrap script. Admin-only workflows therefore need an admin account provisioned separately before they can be used.

## Install Dependencies

Each application has its own `package.json` and lockfile. Run these commands from the project root:

```sh
cd backend
npm ci
cd ..

cd ai-service
npm ci
cd ..

cd frontend
npm ci
cd ..
```

## Configure Environment Variables

Create your own local environment files from the tracked examples. Do not commit `.env` files or put real credentials in example files. In Windows PowerShell, from the project root, run:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item ai-service\.env.example ai-service\.env
```

Edit `backend/.env` and replace the `JWT_SECRET` placeholder with a long, unique secret. If the AI service should use backend appointment history, configure its `MONGO_URI` to use the same database as the backend.

### Backend: `backend/.env`

| Variable | Required | Purpose |
|---|---|---|
| `MONGO_URI` | Yes | MongoDB connection URI. The backend has no default URI. |
| `JWT_SECRET` | Yes for login/authentication | Secret used to sign and verify JWTs. |
| `PORT` | No; defaults to `5000` | Backend HTTP port. |
| `AI_SERVICE_URL` | No; defaults to `http://localhost:5001` | Base URL used by the backend to call the AI service. |
| `CHECK_IN_GRACE_MINUTES` | No; defaults to `30` | Value used by the check-in timing helper. |
| `MISSED_NOTIFICATION_WINDOW_HOURS` | No; defaults to `24` | Notification window for missed appointments. |

The backend notification code also reads `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` for an optional email channel. In-app notifications do not require SMTP. `nodemailer` is not included in the dependencies, so SMTP email delivery is not available after the documented clean install.

### AI service: `ai-service/.env`

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | No; defaults to `5001` | AI service HTTP port. |
| `MONGO_URI` | No; defaults to `mongodb://127.0.0.1:27017/queuewise` | MongoDB URI for reading appointment history. Use the backend's database URI for shared history. |

### Frontend

The frontend does not read environment variables. Vite proxies `/api` requests to `http://localhost:5000` during development, as configured in `frontend/vite.config.js`. No frontend `.env` file is needed.

## Start the Application

Start MongoDB first. Then open three terminals at the project root and run one service in each.

**Terminal 1 — backend API**

```sh
cd backend
npm run dev
```

**Terminal 2 — AI prediction service**

```sh
cd ai-service
npm run dev
```

**Terminal 3 — frontend**

```sh
cd frontend
npm run dev
```

The backend and AI service also provide `npm start` scripts, which run without Node.js watch mode. The expected local URLs are:

| Service | URL |
|---|---|
| Frontend | http://localhost:5173 |
| Backend API | http://localhost:5000 |
| Backend health check | http://localhost:5000/api/health |
| AI service | http://localhost:5001 |
| AI service health check | http://localhost:5001/health |

Open **http://localhost:5173** in your browser. Vite prints the actual frontend URL at startup and may select another port if `5173` is already occupied.

## Useful Development Commands

Run commands from the corresponding service directory:

| Directory | Command | Purpose |
|---|---|---|
| `frontend` | `npm run dev` | Start Vite development server |
| `frontend` | `npm run build` | Create production build in `dist/` |
| `frontend` | `npm run preview` | Preview the production build |
| `frontend` | `npm run lint` | Run ESLint |
| `frontend` | `npm test` | Run frontend tests |
| `backend` | `npm run dev` | Start API with Node watch mode |
| `backend` | `npm start` | Start API normally |
| `backend` | `npm test` | Run backend tests |
| `ai-service` | `npm run dev` | Start prediction service with Node watch mode |
| `ai-service` | `npm start` | Start prediction service normally |
| `ai-service` | `npm test` | Run AI service tests |

## Troubleshooting

- **Backend exits with a MongoDB connection error:** ensure MongoDB is running and `backend/.env` contains a valid `MONGO_URI`.
- **Login or authenticated API requests fail:** set a non-empty `JWT_SECRET` in `backend/.env` and restart the backend.
- **Frontend cannot load API data:** keep the backend running on port `5000`. If you change the backend port, update the `/api` proxy target in `frontend/vite.config.js` to match.
- **AI predictions use a heuristic:** this is expected when MongoDB is unavailable or fewer than eight usable completed appointment samples exist. Check the AI service's `/health` endpoint and its `MONGO_URI`. The backend also uses its own fallback if the AI service is unavailable.
- **A service reports that its port is already in use:** stop the process using the port or set a different `PORT` in the backend or AI service `.env`. Vite selects another available port automatically and prints its URL.
- **`npm ci` reports an unsupported Node.js version:** use Node.js 20.19+ (20.x), 22.13+ (22.x), or 24+ and rerun `npm ci` in the relevant service directory.
