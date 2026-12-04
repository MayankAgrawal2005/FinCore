import { Badge } from "@/components/ui/badge";

export function TransactionStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "completed":
      return <Badge variant="success">Completed</Badge>;
    case "pending":
      return <Badge variant="warning">Pending</Badge>;
    case "failed":
      return <Badge variant="destructive">Failed</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}

export function DisputeStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "open":
      return <Badge variant="warning">Open</Badge>;
    case "in_review":
      return <Badge variant="secondary">In Review</Badge>;
    case "resolved":
      return <Badge variant="success">Resolved</Badge>;
    case "rejected":
      return <Badge variant="destructive">Rejected</Badge>;
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}
