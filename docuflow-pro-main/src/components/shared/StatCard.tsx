import { type LucideIcon } from 'lucide-react';

interface StatCardProps {
  label: string;
  value: string | number;
  change?: string;
  changeType?: 'positive' | 'negative' | 'neutral';
  icon: LucideIcon;
  iconColor?: string;
}

export default function StatCard({ label, value, change, changeType = 'neutral', icon: Icon, iconColor }: StatCardProps) {
  const changeColor = changeType === 'positive' ? 'text-success' : changeType === 'negative' ? 'text-destructive' : 'text-muted-foreground';

  return (
    <div className="stat-card group min-h-[112px]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider leading-tight">
            {label}
          </p>
          <p className="text-2xl font-bold text-foreground mt-1 whitespace-nowrap">
            {value}
          </p>
          {change && (
            <p className={`text-xs mt-1 ${changeColor}`}>{change}</p>
          )}
        </div>
        <div className={`shrink-0 p-2 rounded-lg ${iconColor || 'bg-primary/10'}`}>
          <Icon className="w-4 h-4 text-foreground/60" />
        </div>
      </div>
    </div>
  );
}
