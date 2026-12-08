import { ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip } from "recharts";
import { formatPercent } from "./format";

type Point = { inputAtoms: string; size: number; discount: number; qualifies: boolean | null };

function axisPercent(value: number) {
  return Math.abs(value) >= 100_000 ? `${value.toExponential(1)}%` : formatPercent(value, 1);
}

export function QuoteChart({ points, limitPct, chosen, stale }: {
  points: Point[];
  limitPct: number | null;
  chosen?: string;
  stale: boolean;
}) {
  const numericPoints = points.filter(({ size, discount }) => Number.isFinite(size) && Number.isFinite(discount));
  const hasLimit = !stale && limitPct !== null;
  return (
    <section className="panel panel-body" aria-labelledby="curve-title">
      <div className="panel-head">
        <div>
          <h2 id="curve-title">Discount by sale size</h2>
          <p>Measured discount to the CoinGecko USD mark</p>
        </div>
        {stale && <span className="badge warn">Stale observations</span>}
      </div>
      {numericPoints.length > 0 ? (
        <>
          <div className="chart-area" role="img" aria-label={`Observed quote discounts by tested share of the position. ${hasLimit ? `Limit ${formatPercent(limitPct)}. ` : ""}Exact values are listed below.`}>
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 500, height: 220 }}>
              <ScatterChart margin={{ left: 1, right: 15, top: 15, bottom: 19 }} accessibilityLayer={false}>
                <CartesianGrid stroke="#263039" vertical={false} />
                <XAxis
                  type="number" dataKey="size" name="Share of holding"
                  domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(value: number) => `${value}%`}
                  tickLine={false} axisLine={{ stroke: "#37444d" }} tick={{ fill: "#aeb8bf", fontSize: 11 }}
                  label={{ value: "Share of holding tested", fill: "#aeb8bf", fontSize: 11, position: "bottom", offset: 1 }}
                />
                <YAxis
                  type="number" dataKey="discount" name="Discount to mark" width={53}
                  domain={[Math.min(0, ...numericPoints.map((point) => point.discount)) - .4, Math.max(limitPct ?? 0, ...numericPoints.map((point) => point.discount)) + .4]}
                  tickFormatter={axisPercent} tickLine={false}
                  axisLine={{ stroke: "#37444d" }} tick={{ fill: "#aeb8bf", fontSize: 11 }}
                />
                {hasLimit && <ReferenceLine
                  y={limitPct} stroke="#9af1c9" strokeDasharray="5 4"
                  label={{ value: `Limit ${formatPercent(limitPct)}`, position: "insideTopRight", fill: "#9af1c9", fontSize: 11 }}
                />}
                <Tooltip
                  cursor={false}
                  formatter={(value) => formatPercent(Number(value))}
                  contentStyle={{ background: "#151b21", border: "1px solid #37444d", borderRadius: "7px", fontSize: 12 }}
                  itemStyle={{ color: "#f2f5f4" }}
                />
                <Scatter
                  data={numericPoints} isAnimationActive={false}
                  shape={({ cx, cy, payload }: { cx?: number; cy?: number; payload?: Point }) => (
                    <circle
                      cx={cx} cy={cy} r={payload?.inputAtoms === chosen ? 6 : 4.5}
                      fill={!hasLimit || payload?.qualifies === null ? "#aeb8bf" : payload?.qualifies ? "#9af1c9" : "#ffb493"}
                      stroke={payload?.inputAtoms === chosen ? "#e4ffef" : "#10151a"} strokeWidth={1.5}
                    />
                  )}
                />
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          {hasLimit && <div className="legend"><span>Within limit</span><span className="outside">Over limit</span></div>}
          <p className="chart-caption">Each dot is a tested quote. Routes and prices can change between sizes.</p>
        </>
      ) : points.length === 0 && (
        <p className="chart-caption">Discounts will appear here when a quote and both reference prices are available.</p>
      )}
      {numericPoints.length < points.length && <p className="chart-caption">The table shows discounts outside the chart’s numeric range.</p>}
    </section>
  );
}
