interface StatusBadgeProps {
  status: string;
}

const statusMap: Record<string, string> = {
  verified: 'status-verified',
  pending: 'status-pending',
  rejected: 'status-rejected',
  processing: 'status-processing',
  exception: 'status-exception',
  open: 'status-pending',
  in_review: 'status-processing',
  escalated: 'status-exception',
  resolved: 'status-verified',
  closed: 'status-verified',
  low: 'status-verified',
  medium: 'status-pending',
  high: 'status-exception',
  critical: 'status-rejected',
  sent: 'status-verified',
  failed: 'status-rejected',
};

const labelMap: Record<string, string> = {
  in_review: 'In Review',
};

export default function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span className={`status-badge ${statusMap[status] || 'status-pending'}`}>
      <span className="w-1.5 h-1.5 rounded-full bg-current opacity-60" />
      {labelMap[status] || status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}
