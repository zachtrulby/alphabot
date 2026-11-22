export function serializeBoardReport(r: {
  id: string;
  workspaceId: string;
  title: string;
  body: string;
  status: string;
  createdByUserId: string | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: r.id,
    workspaceId: r.workspaceId,
    title: r.title,
    body: r.body,
    status: r.status,
    createdByUserId: r.createdByUserId,
    sentAt: r.sentAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
