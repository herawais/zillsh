/**
 * The first account: the oldest account still there, the one setup made. It
 * stands for whoever runs Zillsh: what concerns the machine or the cluster
 * Zillsh itself runs on is this account's, whatever its teams.
 */
export async function isFirstAccount(
  db: { query(sql: string): Promise<unknown> },
  userId: string,
): Promise<boolean> {
  const [first] = (await db.query(
    'SELECT id FROM users ORDER BY created_at, id LIMIT 1',
  )) as { id: string }[];
  return first?.id === userId;
}
