import { getBinding, listLocalNotebooks } from "./store.js";

/** Notebook của Guru `guruRef` mà cell ĐANG có bản tại chỗ (binding của bundle ∩ bản đã kéo) - thứ lượt được truy xuất */
export async function localNotebookIdsFor(tenantId: number, guruRef: string): Promise<number[]> {
  if (tenantId <= 0 || !guruRef) return [];
  const b = await getBinding(tenantId, guruRef);
  if (!b || b.notebookIds.length === 0) return [];
  const want = new Set(b.notebookIds);
  return (await listLocalNotebooks(tenantId)).filter((n) => want.has(n.notebookId)).map((n) => n.notebookId);
}
