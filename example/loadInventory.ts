export default async function loadInventory(): Promise<void> {
  const accounts = ['standard', 'premium', 'read-only'].flatMap((type) =>
    Array.from({ length: 5 }, (_, i) => ({
      id: `${type}-${i + 1}`,
      type,
      credentials: { username: `${type}-user-${i + 1}`, password: 'example-only' },
    })),
  );
  const response = await fetch(`${process.env.POOL_URL}/inventory`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ replacementId: 'example-inventory', accounts }),
  });
  if (!response.ok) throw new Error(`Inventory was not loaded: ${await response.text()}`);
}
