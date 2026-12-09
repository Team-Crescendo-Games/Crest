"use client";

import { ResponsiveContainer, Tooltip, PieChart, Pie, Cell } from "recharts";

export interface TagSlice {
  name: string;
  color: string;
  count: number;
  percent: number;
}

export function UserMetrics({ tagData }: { tagData: TagSlice[] }) {
  return (
    <div className="rounded-md border border-border bg-bg-elevated/60 p-4 backdrop-blur-sm">
      <div className="mb-4">
        <h3 className="font-mono text-xs font-medium text-fg-primary">Tasks by Tag</h3>
        <p className="mt-0.5 text-[11px] text-fg-muted">Distribution of tags across all assigned tasks</p>
      </div>

      {tagData.length === 0 ? (
        <div className="flex h-[120px] items-center justify-center">
          <p className="text-[11px] text-fg-muted">No tagged tasks found.</p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-8 sm:flex-row">
          <ResponsiveContainer width={200} height={200} className="shrink-0">
            <PieChart>
              <Pie
                data={tagData}
                dataKey="count"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={60}
                outerRadius={95}
                startAngle={90}
                endAngle={-270}
                paddingAngle={2}
                strokeWidth={0}
              >
                {tagData.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--bg-elevated)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  fontSize: 11,
                  fontFamily: "var(--font-geist-mono), monospace",
                  color: "var(--fg-primary)",
                }}
                formatter={(value, name) => [
                  `${value} task${value !== 1 ? "s" : ""} (${tagData.find((t) => t.name === name)?.percent ?? 0}%)`,
                  name,
                ]}
              />
            </PieChart>
          </ResponsiveContainer>

          <div className="grid w-full flex-1 grid-cols-1 gap-x-10 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {tagData.map((tag) => (
              <div key={tag.name} className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="truncate text-[11px] text-fg-secondary">{tag.name}</span>
                <span className="ml-auto shrink-0 text-[10px] tabular-nums text-fg-muted">
                  {tag.count} · {tag.percent}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
