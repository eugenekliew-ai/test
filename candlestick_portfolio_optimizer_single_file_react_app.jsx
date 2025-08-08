import React, { useEffect, useMemo, useState } from "react";

/**
 * Candlestick Portfolio Optimizer – single‑file React app
 * --------------------------------------------------------
 * What this does (client-only demo):
 * - Select tickers + weights to form a portfolio
 * - Load price data via: (a) CSV upload, (b) paste JSON, or (c) mock generator
 * - Draw simple candlestick charts (SVG)
 * - Detect classic patterns (hammer, doji, engulfing, shooting star)
 * - Backtest rule-based strategies per stock & for the portfolio
 * - Suggest HOLD/BUY/SELL and holding horizons from signals
 *
 * How to plug real data:
 * - Replace fetchBars() implementation below with calls to your provider (e.g., Alpha Vantage, Polygon, Tiingo, Yahoo)
 * - Map to {t, o, h, l, c, v} per day. t as ISO date string.
 *
 * Styling: Tailwind + minimal utility classes
 * UI libs: shadcn/ui (assumed available), lucide-react for icons
 */

import { TrendingUp, Upload, Settings, RefreshCw, Play, Pause, PieChart, BarChart2, Database, FileJson, HelpCircle } from "lucide-react";

// --- Utility Types ---
type Bar = { t: string; o: number; h: number; l: number; c: number; v?: number };
type Series = { ticker: string; bars: Bar[] };

type PatternSignal = {
  name: string;
  strength: number; // 0..1
  direction: "bullish" | "bearish" | "neutral";
  index: number; // bar index where it occurs
};

type StrategyConfig = {
  holdDays: number; // how long to hold after entry if no exit signal
  stopLossPct: number; // e.g., 0.07 = 7%
  takeProfitPct: number; // e.g., 0.2 = 20%
  allowShorts: boolean;
};

// --- Mock symbol universe (feel free to edit) ---
const UNIVERSE = [
  "AAPL", "MSFT", "NVDA", "GOOGL", "AMZN", "META", "TSLA", "JPM", "V", "HD",
  "XOM", "CVX", "PFE", "KO", "PEP", "DIS", "NFLX", "BABA", "NKE", "INTC",
];

// --- Data acquisition (mock + adapters) ---
async function fetchBars(ticker: string, days = 260): Promise<Bar[]> {
  // DEMO: generate mock geometric-brownian-like series with candles
  // Replace with real API calls and map to {t,o,h,l,c}
  const seed = [...ticker].reduce((a, ch) => a + ch.charCodeAt(0), 0);
  const rand = mulberry32(seed);
  const out: Bar[] = [];
  let price = 50 + (rand() * 150);
  const start = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(start);
    d.setDate(d.getDate() - i);
    // skip weekends
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const drift = (rand() - 0.5) * 0.6; // daily drift
    const vol = 1 + (rand() - 0.5) * 0.04;
    const open = price * vol;
    const high = open * (1 + Math.abs(drift) * 0.03 + rand() * 0.01);
    const low = open * (1 - Math.abs(drift) * 0.03 - rand() * 0.01);
    const close = clamp(low * (0.98 + rand() * 0.04), low * 0.999, high * 0.999);
    price = close;
    out.push({ t: d.toISOString().slice(0, 10), o: round2(open), h: round2(high), l: round2(low), c: round2(close) });
  }
  return out;
}

function mulberry32(a: number) {
  return function() {
    let t = (a += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
const round2 = (x: number) => Math.round(x * 100) / 100;

// --- Candlestick pattern detectors (minimalist, educational-quality) ---
function body(o: number, c: number) { return Math.abs(c - o); }
function upperWick(o: number, h: number, c: number) { return h - Math.max(o, c); }
function lowerWick(o: number, l: number, c: number) { return Math.min(o, c) - l; }

function detectDoji(b: Bar): number {
  const bdy = body(b.o, b.c);
  const rng = b.h - b.l || 1e-9;
  // Small body, large wicks ⇒ doji; score 0..1
  return clamp(1 - (bdy / rng) * 4, 0, 1);
}

function detectHammer(b: Bar): number {
  const bdy = body(b.o, b.c);
  const lw = lowerWick(b.o, b.l, b.c);
  const uw = upperWick(b.o, b.h, b.c);
  const rng = b.h - b.l || 1e-9;
  // Lower shadow >= 2x body, upper small
  let score = 0;
  if (lw > 2 * bdy && uw < bdy) score = clamp((lw / rng), 0, 1);
  return score;
}

function detectShootingStar(b: Bar): number {
  const bdy = body(b.o, b.c);
  const lw = lowerWick(b.o, b.l, b.c);
  const uw = upperWick(b.o, b.h, b.c);
  const rng = b.h - b.l || 1e-9;
  let score = 0;
  if (uw > 2 * bdy && lw < bdy) score = clamp((uw / rng), 0, 1);
  return score;
}

function detectBullishEngulfing(prev: Bar, curr: Bar): number {
  // prev red, curr green; curr body engulfs prev body
  if (prev.c >= prev.o || curr.c <= curr.o) return 0;
  const prevLo = Math.min(prev.o, prev.c);
  const prevHi = Math.max(prev.o, prev.c);
  const currLo = Math.min(curr.o, curr.c);
  const currHi = Math.max(curr.o, curr.c);
  if (currLo <= prevLo && currHi >= prevHi) {
    return clamp((currHi - currLo) / (prevHi - prevLo + 1e-9), 0, 1);
  }
  return 0;
}

function detectBearishEngulfing(prev: Bar, curr: Bar): number {
  if (prev.c <= prev.o || curr.c >= curr.o) return 0;
  const prevLo = Math.min(prev.o, prev.c);
  const prevHi = Math.max(prev.o, prev.c);
  const currLo = Math.min(curr.o, curr.c);
  const currHi = Math.max(curr.o, curr.c);
  if (currLo <= prevLo && currHi >= prevHi) {
    return clamp((currHi - currLo) / (prevHi - prevLo + 1e-9), 0, 1);
  }
  return 0;
}

function scanPatterns(bars: Bar[]): PatternSignal[] {
  const out: PatternSignal[] = [];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1];
    const scores: PatternSignal[] = [];
    const doji = detectDoji(b);
    if (doji > 0.6) scores.push({ name: "Doji", strength: doji, direction: "neutral", index: i });
    const hammer = detectHammer(b);
    if (hammer > 0.6) scores.push({ name: "Hammer", strength: hammer, direction: "bullish", index: i });
    const star = detectShootingStar(b);
    if (star > 0.6) scores.push({ name: "Shooting Star", strength: star, direction: "bearish", index: i });
    const bullEng = detectBullishEngulfing(p, b);
    if (bullEng > 0.6) scores.push({ name: "Bullish Engulfing", strength: bullEng, direction: "bullish", index: i });
    const bearEng = detectBearishEngulfing(p, b);
    if (bearEng > 0.6) scores.push({ name: "Bearish Engulfing", strength: bearEng, direction: "bearish", index: i });
    // choose strongest that isn't neutral unless only neutral
    const pri = scores.sort((a,b)=>b.strength-a.strength)[0];
    if (pri) out.push(pri);
  }
  return out;
}

// --- Strategy backtest ---
function backtest(bars: Bar[], cfg: StrategyConfig) {
  type Trade = { entry: number; exit: number; entryIdx: number; exitIdx: number; side: "long" | "short" };
  const signals = scanPatterns(bars);
  const trades: Trade[] = [];
  let i = 1;
  while (i < bars.length - 1) {
    const sig = signals.find(s => s.index === i);
    if (!sig) { i++; continue; }
    const direction = sig.direction === "neutral" ? (bars[i].c > bars[i].o ? "long" : "short") : (sig.direction === "bullish" ? "long" : "short");
    if (direction === "short" && !cfg.allowShorts) { i++; continue; }
    const entry = bars[i + 1].o; // enter next open
    const side = direction;
    let j = i + 1;
    let exit = bars[j].c;
    const stop = side === "long" ? entry * (1 - cfg.stopLossPct) : entry * (1 + cfg.stopLossPct);
    const take = side === "long" ? entry * (1 + cfg.takeProfitPct) : entry * (1 - cfg.takeProfitPct);
    const maxJ = Math.min(bars.length - 1, i + cfg.holdDays);
    for (; j <= maxJ; j++) {
      const b = bars[j];
      // intraday stop/take using H/L
      if (side === "long") {
        if (b.l <= stop) { exit = stop; break; }
        if (b.h >= take) { exit = take; break; }
      } else {
        if (b.h >= stop) { exit = stop; break; }
        if (b.l <= take) { exit = take; break; }
      }
      // early exit on opposite strong signal
      const opp = scanAtIndex(signals, j, side === "long" ? "bearish" : "bullish");
      if (opp) { exit = b.c; break; }
      exit = b.c;
    }
    trades.push({ entry, exit, entryIdx: i + 1, exitIdx: j, side });
    i = Math.max(j, i + 1);
  }
  const equity = simulateEquity(bars, trades);
  const stats = summarize(bars, equity, trades);
  return { trades, equity, stats, signals };
}

function scanAtIndex(sigs: PatternSignal[], idx: number, dir: "bullish" | "bearish") {
  const s = sigs.find(x => x.index === idx && x.direction === dir && x.strength > 0.7);
  return s || null;
}

function simulateEquity(bars: Bar[], trades: { entry:number; exit:number; entryIdx:number; exitIdx:number; side: "long"|"short" }[]) {
  const eq: number[] = new Array(bars.length).fill(1);
  let capital = 1;
  let ti = 0;
  for (let i=1;i<bars.length;i++) {
    eq[i] = capital;
    const t = trades[ti];
    if (t && t.exitIdx === i) {
      const r = t.side === "long" ? (t.exit / t.entry - 1) : (t.entry / t.exit - 1);
      capital *= (1 + r);
      eq[i] = capital;
      ti++;
    }
  }
  return eq;
}

function summarize(bars: Bar[], equity: number[], trades: any[]) {
  const totalRet = equity[equity.length - 1] - 1;
  const returns = trades.map((t: any) => (t.side === "long" ? t.exit / t.entry - 1 : t.entry / t.exit - 1));
  const winRate = returns.length ? returns.filter((r:number)=>r>0).length / returns.length : 0;
  const avgWin = mean(returns.filter((r:number)=>r>0));
  const avgLoss = mean(returns.filter((r:number)=>r<=0));
  const cagr = computeCAGR(bars, equity);
  const maxDD = maxDrawdown(equity);
  return { totalRet, winRate, avgWin, avgLoss, cagr, maxDD, tradesCount: trades.length };
}

const mean = (arr: number[]) => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : 0;

function computeCAGR(bars: Bar[], equity: number[]) {
  const start = new Date(bars[0].t).getTime();
  const end = new Date(bars[bars.length - 1].t).getTime();
  const years = Math.max((end - start) / (365.25*24*3600*1000), 0.01);
  return Math.pow(equity[equity.length - 1], 1/years) - 1;
}

function maxDrawdown(equity: number[]) {
  let peak = equity[0];
  let mdd = 0;
  for (const v of equity) {
    peak = Math.max(peak, v);
    mdd = Math.min(mdd, v/peak - 1);
  }
  return mdd;
}

// --- Simple SVG candlestick chart ---
function CandleChart({ bars, width=700, height=260 }:{ bars:Bar[]; width?:number; height?:number }) {
  const pad = 10;
  const view = bars.slice(-120); // last 120 bars
  const highs = view.map(b=>b.h), lows = view.map(b=>b.l);
  const yMax = Math.max(...highs), yMin = Math.min(...lows);
  const xStep = (width - pad*2) / view.length;
  const yScale = (p:number)=> pad + (yMax - p) * (height - pad*2) / (yMax - yMin + 1e-9);

  return (
    <svg className="w-full" viewBox={`0 0 ${width} ${height}`}> 
      <rect x={0} y={0} width={width} height={height} rx={8} className="fill-slate-50" />
      {/* grid */}
      {Array.from({length:5}).map((_,i)=>{
        const y = pad + i*(height-pad*2)/4;
        return <line key={i} x1={pad} x2={width-pad} y1={y} y2={y} className="stroke-slate-200"/>;
      })}
      {view.map((b, i) => {
        const x = pad + i * xStep + xStep/2;
        const yH = yScale(b.h), yL = yScale(b.l), yO = yScale(b.o), yC = yScale(b.c);
        const isUp = b.c >= b.o;
        const bodyTop = Math.min(yO, yC), bodyH = Math.max(2, Math.abs(yO - yC));
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={yH} y2={yL} className="stroke-slate-500" />
            <rect x={x - Math.max(1, xStep*0.3)/2} y={bodyTop} width={Math.max(1, xStep*0.3)} height={bodyH}
              className={isUp?"fill-emerald-500":"fill-rose-500"} />
          </g>
        );
      })}
    </svg>
  );
}

// --- Portfolio helpers ---
function normalizeWeights(weights: Record<string, number>) {
  const sum = Object.values(weights).reduce((a,b)=>a+b,0) || 1;
  const out: Record<string, number> = {};
  for (const k of Object.keys(weights)) out[k] = weights[k] / sum;
  return out;
}

function mergePortfolioSeries(series: Series[], weights: Record<string, number>) {
  // simple market-close aligned merge by date; assumes same trading days
  const map = new Map<string, number>();
  const dates = series[0]?.bars.map(b=>b.t) || [];
  for (const d of dates) {
    let px = 0;
    for (const s of series) {
      const b = s.bars.find(x=>x.t===d);
      if (!b) continue;
      px += b.c * (weights[s.ticker] || 0);
    }
    map.set(d, px);
  }
  const bars: Bar[] = dates.map((d,i)=>{
    // synthesize OHLC around close for visualization
    const c = map.get(d) || 0;
    const prev = i>0 ? (map.get(dates[i-1])||c) : c;
    const o = prev;
    const h = Math.max(o, c) * 1.003;
    const l = Math.min(o, c) * 0.997;
    return { t:d, o, h, l, c };
  });
  return bars;
}

// --- UI ---
export default function App() {
  const [selected, setSelected] = useState<string[]>(["AAPL","MSFT","NVDA"]);
  const [weights, setWeights] = useState<Record<string, number>>({ AAPL: 0.4, MSFT: 0.35, NVDA: 0.25 });
  const [data, setData] = useState<Record<string, Series>>({});
  const [loading, setLoading] = useState(false);
  const [cfg, setCfg] = useState<StrategyConfig>({ holdDays: 8, stopLossPct: 0.06, takeProfitPct: 0.18, allowShorts: false });

  // Load mock data for selected
  useEffect(()=>{ (async()=>{
    setLoading(true);
    const entries: [string, Series][] = [];
    for (const t of selected) {
      const bars = await fetchBars(t, 340);
      entries.push([t, { ticker: t, bars }]);
      await delay(10);
    }
    setData(Object.fromEntries(entries));
    setLoading(false);
  })(); }, [selected.join(",")]);

  const normW = useMemo(()=>normalizeWeights(weights), [weights, selected.join(",")]);
  const allHaveData = selected.every(t => data[t]);

  const perStockResults = useMemo(()=>{
    if (!allHaveData) return {} as Record<string, ReturnType<typeof backtest>>;
    const out: Record<string, ReturnType<typeof backtest>> = {};
    for (const t of selected) out[t] = backtest(data[t].bars, cfg);
    return out;
  }, [data, allHaveData, cfg, selected.join(",")]);

  const portfolioBars = useMemo(()=>{
    if (!allHaveData) return [] as Bar[];
    const series = selected.map(t=>data[t]);
    return mergePortfolioSeries(series, normW);
  }, [data, allHaveData, normW, selected.join(",")]);

  const portfolioResults = useMemo(()=>{
    if (!portfolioBars.length) return null as any;
    return backtest(portfolioBars, cfg);
  }, [portfolioBars, cfg]);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <PieChart className="w-7 h-7"/>
            <h1 className="text-2xl font-bold">Candlestick Portfolio Optimizer</h1>
          </div>
          <div className="flex items-center gap-2 text-sm opacity-80">
            <HelpCircle className="w-4 h-4"/> <span>Educational demo • Not financial advice</span>
          </div>
        </header>

        {/* Controls */}
        <div className="grid md:grid-cols-3 gap-4">
          <Card title="1) Select tickers & weights" icon={<Database className="w-4 h-4"/>}>
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {UNIVERSE.map(t => (
                  <button key={t}
                    onClick={()=>toggleTicker(selected, setSelected, t, setWeights)}
                    className={`px-2 py-1 rounded-full border ${selected.includes(t)?"bg-emerald-600 text-white border-emerald-700":"bg-white hover:bg-slate-50"}`}>
                    {t}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                {selected.map(t => (
                  <div key={t} className="grid grid-cols-6 items-center gap-2">
                    <div className="col-span-2 font-semibold">{t}</div>
                    <input type="number" step="0.01" value={weights[t] ?? 0}
                      onChange={e=>setWeights(w => ({...w, [t]: parseFloat(e.target.value || "0")}))}
                      className="col-span-2 px-2 py-1 rounded border bg-white"/>
                    <div className="col-span-2 text-sm text-slate-600">weight</div>
                  </div>
                ))}
                <div className="text-xs text-slate-500">Weights auto-normalize to 100%.</div>
              </div>
            </div>
          </Card>

          <Card title="2) Strategy settings" icon={<Settings className="w-4 h-4"/>}>
            <div className="grid grid-cols-2 gap-3">
              <LabeledNumber label="Hold days" value={cfg.holdDays} min={2} max={30}
                onChange={v=>setCfg(c=>({...c, holdDays: v}))} />
              <LabeledNumber label="Stop loss %" value={cfg.stopLossPct*100} step={0.5}
                onChange={v=>setCfg(c=>({...c, stopLossPct: v/100}))} />
              <LabeledNumber label="Take profit %" value={cfg.takeProfitPct*100} step={0.5}
                onChange={v=>setCfg(c=>({...c, takeProfitPct: v/100}))} />
              <div className="flex items-center gap-2 col-span-2">
                <input id="shorts" type="checkbox" checked={cfg.allowShorts}
                  onChange={e=>setCfg(c=>({...c, allowShorts: e.target.checked}))} />
                <label htmlFor="shorts" className="text-sm">Allow short trades</label>
              </div>
            </div>
          </Card>

          <Card title="3) Load / import data" icon={<Upload className="w-4 h-4"/>}>
            <div className="space-y-3 text-sm">
              <p>Using <b>mock market data</b> for now. Replace <code>fetchBars()</code> with a real API.</p>
              <div className="flex gap-2">
                <button onClick={()=>reload(selected, setData, setLoading)} className="btn"> <RefreshCw className="w-4 h-4"/> Refresh mock data</button>
                <CsvUpload onSeries={(ticker, bars)=>
                  setData(d=>({...d, [ticker]: { ticker, bars }}))} />
                <JsonPaste onSeries={(ticker, bars)=>
                  setData(d=>({...d, [ticker]: { ticker, bars }}))} />
              </div>
            </div>
          </Card>
        </div>

        {/* Portfolio Chart & KPIs */}
        <Card title="Portfolio (synthetic close from weighted components)" icon={<BarChart2 className="w-4 h-4"/>}>
          {loading || !portfolioBars.length ? (
            <div className="py-16 text-center text-slate-500">{loading?"Loading data...":"Select tickers to begin."}</div>
          ) : (
            <div className="space-y-3">
              <CandleChart bars={portfolioBars} />
              {portfolioResults && (
                <Kpis {...portfolioResults.stats} />
              )}
            </div>
          )}
        </Card>

        {/* Per-stock sections */}
        <div className="grid md:grid-cols-2 gap-4">
          {selected.map(t => (
            <Card key={t} title={`${t} – price & signals`} icon={<TrendingUp className="w-4 h-4"/>}>
              {!data[t] ? <div className="py-10 text-center">Loading {t}...</div> : (
                <div className="space-y-3">
                  <CandleChart bars={data[t].bars} />
                  <SignalsTable bars={data[t].bars} />
                  {perStockResults[t] && <Kpis {...perStockResults[t].stats} />}
                </div>
              )}
            </Card>
          ))}
        </div>

        {/* Suggested actions */}
        {portfolioResults && (
          <Card title="Suggested actions (next session)" icon={<Play className="w-4 h-4"/>}>
            <ActionSuggestions selected={selected} weights={normW} data={data} cfg={cfg} />
          </Card>
        )}

        <footer className="text-xs text-slate-500 pt-6">
          This is an educational tool for exploring candlestick heuristics. It does not constitute financial advice.
        </footer>
      </div>
    </div>
  );
}

function Card({ title, icon, children }:{ title:string; icon?:React.ReactNode; children:React.ReactNode }){
  return (
    <section className="bg-white rounded-2xl shadow p-4">
      <div className="flex items-center gap-2 mb-3">
        {icon}
        <h2 className="font-semibold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function LabeledNumber({ label, value, onChange, min=0, max=100, step=1 }:{label:string; value:number; onChange:(v:number)=>void; min?:number; max?:number; step?:number}){
  return (
    <label className="text-sm">
      <div className="mb-1">{label}: <b>{typeof value === 'number' ? value.toFixed( (step<1)?2:0 ) : value}</b></div>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={e=>onChange(parseFloat(e.target.value))} className="w-full"/>
    </label>
  );
}

function Kpis({ totalRet, winRate, avgWin, avgLoss, cagr, maxDD, tradesCount }:{ totalRet:number; winRate:number; avgWin:number; avgLoss:number; cagr:number; maxDD:number; tradesCount:number }){
  const fmtPct = (x:number)=> (x*100).toFixed(1) + "%";
  return (
    <div className="grid md:grid-cols-6 gap-3 text-sm">
      <Kpi label="Total return" value={fmtPct(totalRet)} />
      <Kpi label="CAGR" value={fmtPct(cagr)} />
      <Kpi label="Max drawdown" value={fmtPct(maxDD)} />
      <Kpi label="Win rate" value={fmtPct(winRate)} />
      <Kpi label="Avg win" value={fmtPct(avgWin || 0)} />
      <Kpi label="Avg loss" value={fmtPct(avgLoss || 0)} />
      <Kpi label="Trades" value={String(tradesCount)} />
    </div>
  );
}

function Kpi({ label, value }:{ label:string; value:string }){
  return (
    <div className="bg-slate-50 rounded-xl p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-lg font-semibold">{value}</div>
    </div>
  );
}

function SignalsTable({ bars }:{ bars:Bar[] }){
  const sigs = scanPatterns(bars);
  const last = sigs[sigs.length - 1];
  return (
    <div className="overflow-auto text-sm">
      <div className="mb-2">
        {last ? (
          <span>
            Latest signal: <b>{last.name}</b> ({last.direction}) with strength {(last.strength*100|0)}% on {bars[last.index].t}
          </span>
        ) : <span>No strong signals recently.</span>}
      </div>
      <table className="w-full border text-xs">
        <thead className="bg-slate-100">
          <tr>
            <th className="p-2 text-left">Date</th>
            <th className="p-2 text-left">Signal</th>
            <th className="p-2 text-left">Dir</th>
            <th className="p-2 text-right">Strength</th>
            <th className="p-2 text-right">Close</th>
          </tr>
        </thead>
        <tbody>
          {sigs.slice(-40).reverse().map((s, i) => (
            <tr key={i} className="border-t">
              <td className="p-2">{bars[s.index].t}</td>
              <td className="p-2">{s.name}</td>
              <td className="p-2">{s.direction}</td>
              <td className="p-2 text-right">{(s.strength*100|0)}%</td>
              <td className="p-2 text-right">{bars[s.index].c.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ActionSuggestions({ selected, weights, data, cfg }:{ selected:string[]; weights:Record<string, number>; data:Record<string, Series>; cfg:StrategyConfig }){
  const rows = selected.map(t => {
    const bars = data[t]?.bars || [];
    const sigs = scanPatterns(bars);
    const last = sigs[sigs.length - 1];
    const w = weights[t] || 0;
    if (!last) return { t, w, action: "HOLD", rationale: "No strong signal" } as const;
    const dir = last.direction;
    const action = dir === "bullish" ? "BUY / INCREASE" : (dir === "bearish" ? (cfg.allowShorts ? "SHORT / HEDGE" : "TRIM / HEDGE") : "HOLD");
    const rationale = `${last.name} (${(last.strength*100|0)}%) on ${bars[last.index].t}`;
    const horizon = `${cfg.holdDays} trading days or until opposite signal, SL ${Math.round(cfg.stopLossPct*100)}%, TP ${Math.round(cfg.takeProfitPct*100)}%`;
    return { t, w, action, rationale, horizon };
  });

  return (
    <div className="overflow-auto text-sm">
      <table className="w-full border">
        <thead className="bg-slate-100">
          <tr>
            <th className="p-2 text-left">Ticker</th>
            <th className="p-2 text-right">Weight</th>
            <th className="p-2 text-left">Suggested Action</th>
            <th className="p-2 text-left">Rationale</th>
            <th className="p-2 text-left">Holding Plan</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r,i)=> (
            <tr key={i} className="border-t">
              <td className="p-2 font-semibold">{r.t}</td>
              <td className="p-2 text-right">{(r.w*100).toFixed(1)}%</td>
              <td className="p-2">{r.action}</td>
              <td className="p-2">{r.rationale}</td>
              <td className="p-2">{r.horizon}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- Data import widgets ---
function CsvUpload({ onSeries }:{ onSeries: (ticker:string, bars:Bar[])=>void }){
  const id = "csv"+Math.random().toString(36).slice(2);
  return (
    <label htmlFor={id} className="btn cursor-pointer">
      <Upload className="w-4 h-4"/> CSV
      <input id={id} type="file" accept=".csv" className="hidden"
        onChange={async e=>{
          const file = e.target.files?.[0];
          if (!file) return;
          const text = await file.text();
          const rows = text.trim().split(/\r?\n/).map(r=>r.split(","));
          // Expect header: t,o,h,l,c,v,ticker?
          const hdr = rows[0].map(x=>x.trim().toLowerCase());
          const iT = hdr.indexOf("t") >=0 ? hdr.indexOf("t") : hdr.indexOf("date");
          const iO = hdr.indexOf("o") >=0 ? hdr.indexOf("o") : hdr.indexOf("open");
          const iH = hdr.indexOf("h") >=0 ? hdr.indexOf("h") : hdr.indexOf("high");
          const iL = hdr.indexOf("l") >=0 ? hdr.indexOf("l") : hdr.indexOf("low");
          const iC = hdr.indexOf("c") >=0 ? hdr.indexOf("c") : hdr.indexOf("close");
          const iV = hdr.indexOf("v") >=0 ? hdr.indexOf("v") : hdr.indexOf("volume");
          const iTk = hdr.indexOf("ticker");
          const body = rows.slice(1);
          const byTicker: Record<string, Bar[]> = {};
          for (const r of body) {
            const t = r[iTk] || "IMPORTED";
            byTicker[t] = byTicker[t] || [];
            byTicker[t].push({ t: r[iT], o: +r[iO], h: +r[iH], l: +r[iL], c: +r[iC], v: iV>=0? +r[iV] : undefined });
          }
          for (const [tick, bars] of Object.entries(byTicker)) onSeries(tick, bars);
        }} />
    </label>
  );
}

function JsonPaste({ onSeries }:{ onSeries: (ticker:string, bars:Bar[])=>void }){
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("[");
  return (
    <>
      <button className="btn" onClick={()=>setOpen(true)}><FileJson className="w-4 h-4"/> JSON</button>
      {open && (
        <div className="fixed inset-0 bg-black/40 grid place-items-center">
          <div className="bg-white rounded-2xl shadow-xl w-[min(90vw,700px)] p-4 space-y-3">
            <h3 className="font-semibold">Paste JSON bars</h3>
            <p className="text-xs text-slate-600">Format: <code>[{`{ t, o, h, l, c, v? }`}...]</code> and choose a ticker.</p>
            <textarea value={text} onChange={e=>setText(e.target.value)} className="w-full h-40 p-2 border rounded"></textarea>
            <div className="flex gap-2 items-center">
              <input id="tkr" placeholder="Ticker (e.g., AAPL)" className="border rounded px-2 py-1" />
              <button className="btn" onClick={()=>{
                const el = document.getElementById("tkr") as HTMLInputElement;
                try {
                  const arr = JSON.parse(text);
                  if (!Array.isArray(arr)) throw new Error("JSON must be an array of bars");
                  const ticker = (el.value || "IMPORTED").toUpperCase();
                  onSeries(ticker, arr);
                  setOpen(false);
                } catch (e:any) { alert(e.message); }
              }}>Import</button>
              <button className="btn-ghost" onClick={()=>setOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// --- Small helpers ---
const delay = (ms:number)=>new Promise(res=>setTimeout(res,ms));

function toggleTicker(selected:string[], setSelected: (s:string[])=>void, t:string, setWeights: (u: any)=>void) {
  if (selected.includes(t)) {
    setSelected(selected.filter(x=>x!==t));
  } else {
    setSelected([...selected, t]);
    setWeights((w:Record<string,number>)=> ({...w, [t]: 0.1}));
  }
}

// --- Minimal button styles ---
const btn = `inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border bg-white hover:bg-slate-50 shadow-sm`;
const btnGhost = `inline-flex items-center gap-2 px-3 py-1.5 rounded-xl hover:bg-slate-100`;

declare global { interface HTMLElementTagNameMap { "app-root": HTMLElement } }

// Add some utility classes
const style = document.createElement('style');
style.innerHTML = `
  .btn { ${btn} }
  .btn-ghost { ${btnGhost} }
`;
document.head.appendChild(style);
