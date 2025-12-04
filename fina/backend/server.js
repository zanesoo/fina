import express from 'express';
import fetch from 'node-fetch';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// Rate limiter
const limiter = rateLimit({ windowMs: 60*1000, max: 60 });
app.use(limiter);

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const ALPHA_URL = 'https://www.alphavantage.co/query';

app.get('/', (req, res) => res.json({ ok: true, service: 'fina-backend' }));

// Fetch fundamentals server-side from Alpha Vantage and compute metrics
app.get('/api/fundamentals', async (req, res) => {
  try {
    const symbol = req.query.symbol;
    if (!symbol) return res.status(400).json({ error: 'Missing symbol query parameter' });
    const alphaKey = process.env.ALPHA_VANTAGE_KEY;
    if (!alphaKey) return res.status(500).json({ error: 'Alpha Vantage key not configured' });

    // Helper to call Alpha Vantage
    async function callAlpha(params) {
      const url = new URL(params, '${ALPHA_URL}');
      url.searchParams.set('apikey', alphaKey);
      const r = await fetch(url.toString());
      return r.json();
    }

    // Parallel requests
    const [overview, income, balance, cashflow] = await Promise.all([
      fetch(`${ALPHA_URL}?function=OVERVIEW&symbol=${symbol}&apikey=${alphaKey}`).then(r=>r.json()),
      fetch(`${ALPHA_URL}?function=INCOME_STATEMENT&symbol=${symbol}&apikey=${alphaKey}`).then(r=>r.json()),
      fetch(`${ALPHA_URL}?function=BALANCE_SHEET&symbol=${symbol}&apikey=${alphaKey}`).then(r=>r.json()),
      fetch(`${ALPHA_URL}?function=CASH_FLOW&symbol=${symbol}&apikey=${alphaKey}`).then(r=>r.json())
    ]);

    // Basic parsing: take annualReports arrays (most recent first)
    const latestIncome = (income && income.annualReports && income.annualReports[0]) || {};
    const latestBalance = (balance && balance.annualReports && balance.annualReports[0]) || {};
    const latestCash = (cashflow && cashflow.annualReports && cashflow.annualReports[0]) || {};

    // Create numeric helpers
    const toNum = (s) => { if (s===undefined || s===null) return NaN; const n = Number(String(s).replace(/[^0-9.-]/g,'')); return isNaN(n) ? NaN : n; };

    // Build financials object with arrays (most recent first)
    const getSeries = (reports, field) => (reports && Array.isArray(reports)) ? reports.map(r=>toNum(r[field])) : [];

    const financials = {
      symbol,
      name: overview?.Name || null,
      exchange: overview?.Exchange || null,
      revenues: getSeries(income.annualReports, 'totalRevenue'),
      netIncome: getSeries(income.annualReports, 'netIncome'),
      operatingIncome: getSeries(income.annualReports, 'operatingIncome'),
      cogs: getSeries(income.annualReports, 'costOfRevenue'),
      assets: getSeries(balance.annualReports, 'totalAssets'),
      equity: getSeries(balance.annualReports, 'totalShareholderEquity'),
      currentAssets: getSeries(balance.annualReports, 'totalCurrentAssets'),
      currentLiabilities: getSeries(balance.annualReports, 'totalCurrentLiabilities'),
      totalLiabilities: getSeries(balance.annualReports, 'totalLiabilities'),
      freeCashFlow: getSeries(cashflow.annualReports, 'freeCashFlow'),
      operatingCashFlow: getSeries(cashflow.annualReports, 'operatingCashflow'),
      interestExpense: getSeries(income.annualReports, 'interestExpense'),
      sharesOutstanding: overview && overview.SharesOutstanding ? toNum(overview.SharesOutstanding) : null,
      marketCap: overview && overview.MarketCapitalization ? toNum(overview.MarketCapitalization) : null
    };

    // Compute common ratios using latest available values
    const latest = (arr) => (Array.isArray(arr) && arr.length>0) ? arr[0] : NaN;
    const metrics = {};
    metrics.revenue = latest(financials.revenues);
    metrics.netIncome = latest(financials.netIncome);
    metrics.assets = latest(financials.assets);
    metrics.equity = latest(financials.equity);
    metrics.grossMargin = (!isNaN(latest(financials.revenues)) && !isNaN(latest(financials.cogs)) && latest(financials.revenues)!==0) ? (latest(financials.revenues)-latest(financials.cogs))/latest(financials.revenues) : NaN;
    metrics.operatingMargin = (!isNaN(latest(financials.revenues)) && !isNaN(latest(financials.operatingIncome)) && latest(financials.revenues)!==0) ? latest(financials.operatingIncome)/latest(financials.revenues) : NaN;
    metrics.netMargin = (!isNaN(metrics.revenue) && !isNaN(metrics.netIncome) && metrics.revenue!==0) ? metrics.netIncome/metrics.revenue : NaN;
    metrics.roa = (!isNaN(metrics.assets) && !isNaN(metrics.netIncome) && metrics.assets!==0) ? metrics.netIncome/metrics.assets : NaN;
    metrics.roe = (!isNaN(metrics.equity) && !isNaN(metrics.netIncome) && metrics.equity!==0) ? metrics.netIncome/metrics.equity : NaN;
    metrics.fcfToNet = (!isNaN(latest(financials.freeCashFlow)) && !isNaN(metrics.netIncome) && metrics.netIncome!==0) ? latest(financials.freeCashFlow)/metrics.netIncome : NaN;
    metrics.currentRatio = (!isNaN(latest(financials.currentAssets)) && !isNaN(latest(financials.currentLiabilities)) && latest(financials.currentLiabilities)!==0) ? latest(financials.currentAssets)/latest(financials.currentLiabilities) : NaN;
    metrics.debtToEquity = (!isNaN(latest(financials.totalLiabilities)) && !isNaN(metrics.equity) && metrics.equity!==0) ? latest(financials.totalLiabilities)/metrics.equity : NaN;
    metrics.interestCoverage = (!isNaN(latest(financials.operatingIncome)) && !isNaN(latest(financials.interestExpense)) && Math.abs(latest(financials.interestExpense))>0) ? latest(financials.operatingIncome)/Math.abs(latest(financials.interestExpense)) : NaN;

    // Simple growth rates (year over year) using first two entries where available
    const calcGrowth = (arr) => {
      if (!Array.isArray(arr) || arr.length<2) return NaN;
      const a = arr[0], b = arr[1];
      if (isNaN(a) || isNaN(b) || b===0) return NaN;
      return (a-b)/Math.abs(b);
    };
    metrics.revenueGrowth = calcGrowth(financials.revenues);
    metrics.netIncomeGrowth = calcGrowth(financials.netIncome);

    return res.json({ financials, metrics, overview });
  } catch (err) {
    console.error('fundamentals error', err);
    return res.status(500).json({ error: 'Failed to fetch fundamentals', detail: err.message || String(err) });
  }
});

// AI analysis endpoint: accepts metrics (or symbol) and returns GPT analysis
app.post('/api/generate-analysis', async (req, res) => {
  try {
    const { symbol, metrics, financials } = req.body;
    if (!metrics && !symbol) return res.status(400).json({ error: 'Provide metrics or symbol' });
    const openaiKey = process.env.OPENAI_API_KEY;
    if (!openaiKey) return res.status(500).json({ error: 'OpenAI key not configured' });

    const dataForPrompt = metrics ? metrics : financials ? financials.metrics : {};
    const companyName = symbol || (financials && financials.symbol) || 'Company';

    const prompt = [
      { role: 'system', content: 'You are a senior financial analyst. Produce a concise, professional analysis.' },
      { role: 'user', content: `Company: ${companyName}\nMetrics: ${JSON.stringify(dataForPrompt, null, 2)}\nRespond with: 1) 2-line summary, 2) Strengths (bullets), 3) Weaknesses (bullets), 4) Recommendations (bullets). Keep concise.` }
    ];

    const aiResp = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${openaiKey}` },
      body: JSON.stringify({ model: 'gpt-5-mini', messages: prompt, temperature: 0.35, max_tokens: 700 })
    });

    if (!aiResp.ok) {
      const txt = await aiResp.text();
      console.error('OpenAI err', aiResp.status, txt);
      return res.status(502).json({ error: 'OpenAI API error', detail: txt });
    }

    const aiData = await aiResp.json();
    const analysis = aiData?.choices?.[0]?.message?.content || 'No analysis returned';
    return res.json({ analysis });
  } catch (err) {
    console.error('analysis error', err);
    return res.status(500).json({ error: 'AI analysis failed', detail: err.message || String(err) });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`fina-backend listening on ${PORT}`));
