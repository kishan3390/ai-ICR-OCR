interface ConfidenceMeterProps {
  value: number;
  showLabel?: boolean;
}

export default function ConfidenceMeter({ value, showLabel = true }: ConfidenceMeterProps) {
  const color = value >= 90 ? 'bg-success' : value >= 70 ? 'bg-warning' : 'bg-destructive';
  const textColor = value >= 90 ? 'text-success' : value >= 70 ? 'text-warning' : 'text-destructive';

  return (
    <div className="flex items-center gap-2">
      <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${value}%` }} />
      </div>
      {showLabel && <span className={`text-xs font-medium ${textColor}`}>{value.toFixed(1)}%</span>}
    </div>
  );
}
