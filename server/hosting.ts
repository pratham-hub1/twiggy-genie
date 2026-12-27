// The hosted client sends a short-lived bearer to this URL. Never derive it
// from a request header or allow an unrelated outbound MCP endpoint.
export function hostedConfig(env: NodeJS.ProcessEnv) {
  const origin = env.APP_ORIGIN;
  if (
    !origin ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin
  )
    throw Error(
      "Set APP_ORIGIN to the exact HTTPS origin without a trailing slash",
    );
  const mcp = origin + "/mcp";
  if (env.MCP_INTERNAL_URL && env.MCP_INTERNAL_URL !== mcp)
    throw Error("Hosted MCP must use APP_ORIGIN");
  if (
    env.GENIE_PROVIDER !== "openai-compatible" ||
    env.GENIE_ENDPOINT !==
      "https://integrate.api.nvidia.com/v1/chat/completions" ||
    !env.GENIE_MODEL?.trim() ||
    !env.GENIE_API_KEY?.trim()
  )
    throw Error("Configure the Online Genie NVIDIA provider");
  return { APP_ORIGIN: origin, MCP_INTERNAL_URL: mcp };
}

// Supabase's pooler uses a private trust root. Scope it to this connection.
export function databaseUrl(value: string, hosted: boolean) {
  if (!hosted) return value;
  const url = new URL(value);
  if (!url.hostname.endsWith(".pooler.supabase.com")) return value;
  url.searchParams.set("sslmode", "verify-full");
  url.searchParams.set("sslrootcert", "deployment/prod-ca-2021.crt");
  return url.href;
}
