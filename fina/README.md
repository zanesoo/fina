# fina (monorepo) - Full App Prototype

This monorepo contains:
- backend/  -> Express server that fetches fundamentals from Alpha Vantage and proxies OpenAI for AI analysis
- frontend/ -> Mobile-first single-file React + Tailwind app (static)

## Quickstart (local)

1. Backend
   - cd backend
   - copy .env.example to .env and set your keys:
     OPENAI_API_KEY=sk-...
     ALPHA_VANTAGE_KEY=...
   - npm install
   - npm start
   - Backend listens on port 5000

2. Frontend (development)
   - Open frontend/index.html in your browser (or host as static site)
   - Edit frontend/index.html and set BACKEND_URL to your deployed backend (e.g., Railway)
   - Set ALPHA_KEY if you plan to call Alpha Vantage directly (not required because backend handles fundamentals)

## Deployment
- Backend: Railway (connect this repo, set environment variables OPENAI_API_KEY and ALPHA_VANTAGE_KEY)
- Frontend: GitHub Pages (move frontend folder contents to docs/ and enable Pages on main/docs)

## Endpoints
- GET /api/fundamentals?symbol=KO
- POST /api/generate-analysis  body: {"symbol":"KO","metrics":{...}}

## Notes
- For production: consider caching fundamentals, adding auth, and monitoring usage.
