export async function api<T>(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
): Promise<T> {
  const r = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok)
    throw Error(
      (data.error?.message ?? data.error ?? "Request failed")
        .replaceAll("_", " ")
        .toLowerCase(),
    );
  return data;
}
