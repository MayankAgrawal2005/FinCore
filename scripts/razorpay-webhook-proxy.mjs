import http from "node:http";

const LISTEN_HOST = "127.0.0.1";
const LISTEN_PORT = 5055;
const TARGET_HOST = "127.0.0.1";
const TARGET_PORT = 5000;
const ALLOWED_PATH = "/api/v1/webhooks/razorpay";

const server = http.createServer((req, res) => {
  const pathname = (req.url ?? "/").split("?")[0];

  if (pathname !== ALLOWED_PATH) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: {
          code: "ENDPOINT_NOT_EXPOSED",
          message: "Only POST /api/v1/webhooks/razorpay is exposed on this webhook proxy.",
        },
      })
    );
    return;
  }

  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "application/json", Allow: "POST" });
    res.end(
      JSON.stringify({
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "Only POST is permitted for Razorpay webhooks.",
        },
      })
    );
    return;
  }

  const forwardedHeaders = {};
  for (const key of [
    "content-type",
    "content-length",
    "x-razorpay-signature",
    "x-razorpay-event-id",
    "x-request-id",
    "user-agent",
  ]) {
    if (req.headers[key] !== undefined) {
      forwardedHeaders[key] = req.headers[key];
    }
  }

  const proxyReq = http.request(
    {
      hostname: TARGET_HOST,
      port: TARGET_PORT,
      path: ALLOWED_PATH,
      method: "POST",
      headers: forwardedHeaders,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            code: "BACKEND_UNREACHABLE",
            message: "Express backend is unavailable on 127.0.0.1:5000.",
          },
        })
      );
    }
  });

  req.pipe(proxyReq);
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(
    `[webhook-proxy] Listening on http://${LISTEN_HOST}:${LISTEN_PORT} -> POST http://${TARGET_HOST}:${TARGET_PORT}${ALLOWED_PATH}`
  );
});
