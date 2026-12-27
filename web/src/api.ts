export const chatHeaders = { "X-Genie-Version": "2", "X-Genie-Revisions": "1" };
export async function api<T>(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
): Promise<T> {
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(path === "chat/offers/display" && chatHeaders),
    },
    body: JSON.stringify(body),
  });
  if (
    r.status === 401 &&
    path !== "profile" &&
    !["auth/login", "auth/signup"].includes(path)
  ) {
    location.reload();
    throw Error("Please sign in again.");
  }
  const data = await r.json();
  if (!r.ok)
    throw Error(
      (data.error?.message ?? data.error ?? "Request failed")
        .replaceAll("_", " ")
        .toLowerCase(),
    );
  return data;
}
