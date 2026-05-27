const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "https://celvhcfnhyjgosqburno.supabase.co";
const SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const CERT_PASSWORD = Deno.env.get("CERT_PASSWORD") || "";
const CERT_BUCKET = Deno.env.get("CERT_BUCKET") || "tpklog-certificados";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

async function listStorageFolder(prefix = "") {
  if (!SERVICE_ROLE_KEY) return [];
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${CERT_BUCKET}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      apikey: SERVICE_ROLE_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      prefix,
      limit: 50,
      offset: 0,
      sortBy: { column: "name", order: "asc" }
    })
  });
  if (!response.ok) return [];
  const files = await response.json();
  return Array.isArray(files) ? files : [];
}

async function listCertificateFiles(prefix = "", depth = 0) {
  const files = await listStorageFolder(prefix);
  const certificates = [];
  for (const file of files) {
    const name = String(file.name || "");
    const fullName = prefix ? `${prefix}/${name}` : name;
    const lowerName = name.toLowerCase();
    const isFolder = !String(file.id || "") && !lowerName.includes(".");
    const metadataText = JSON.stringify(file.metadata || {}).toLowerCase();
    const looksLikeCertificate =
      lowerName.endsWith(".pfx") ||
      lowerName.endsWith(".p12") ||
      lowerName.includes("certificado") ||
      lowerName.includes("certificate") ||
      metadataText.includes("pkcs") ||
      metadataText.includes("x-pkcs12");
    if (looksLikeCertificate && !isFolder) {
      certificates.push({ ...file, name: fullName });
    } else if (isFolder && depth < 5) {
      certificates.push(...await listCertificateFiles(fullName, depth + 1));
    }
  }
  return certificates;
}

async function saveFiscalRequest(payload: Record<string, unknown>, result: Record<string, unknown>) {
  if (!SERVICE_ROLE_KEY) return null;
  const response = await fetch(`${SUPABASE_URL}/rest/v1/tpklog_fiscal_requests`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      apikey: SERVICE_ROLE_KEY,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: JSON.stringify({
      kind: "nfse",
      status: result.status || "draft_received",
      payload,
      result
    })
  });
  if (!response.ok) return null;
  const rows = await response.json();
  return Array.isArray(rows) ? rows[0] : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Use POST." }, 405);
  }

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: "JSON invalido." }, 400);
  }

  const totals = payload.totals as Record<string, unknown> | undefined;
  const service = payload.service as Record<string, unknown> | undefined;
  const invoices = Array.isArray(payload.invoices) ? payload.invoices : [];
  const certificateFiles = await listCertificateFiles();
  const missing = [
    !SERVICE_ROLE_KEY ? "SERVICE_ROLE_KEY" : "",
    !CERT_PASSWORD ? "CERT_PASSWORD" : "",
    !certificateFiles.length ? `arquivo .pfx no bucket privado ${CERT_BUCKET}` : ""
  ].filter(Boolean);

  const result = {
    status: missing.length ? "draft_received_pending_config" : "draft_received_ready_to_sign",
    message: missing.length
      ? `Pre-fatura recebida. Ainda falta configurar: ${missing.join(", ")}.`
      : "Pre-fatura recebida. Certificado e secrets encontrados. Proximo passo: montar/assinar XML da NFS-e/CT-e.",
    received: {
      company: payload.company || "",
      mode: payload.mode || "",
      serviceType: service?.type || "",
      serviceDescription: service?.description || "",
      nfs: invoices.length,
      freight: Number(totals?.freight || 0),
      issRate: Number(service?.issRate || totals?.issRate || 0),
      issValue: Number(service?.issValue || totals?.issValue || 0),
      weight: Number(totals?.weight || 0)
    },
    certificateBucket: CERT_BUCKET,
    certificateFiles: certificateFiles.map((file) => file.name),
    missing
  };

  const saved = await saveFiscalRequest(payload, result);

  return jsonResponse({
    ...result,
    requestId: saved?.id || null
  });
});
