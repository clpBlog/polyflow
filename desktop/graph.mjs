import { createServer } from "node:http";
import { ApiError } from "../server/http.mjs";

// Register http://localhost under "Mobile and desktop applications" in Entra.
// Only this short-lived callback uses a port. It never serves workspace data.
export async function requestAuthorization({ state, open, signal }) {
  signal.throwIfAborted();
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 });
  let timer, abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      timer = setTimeout(() => reject(new ApiError(408, "GRAPH_AUTH_TIMEOUT",
        "Microsoft 授权超时，请重新登录。")), 600_000);
      server.on("error", () => reject(new ApiError(503, "GRAPH_CALLBACK_UNAVAILABLE",
        "无法在这台电脑上接收 Microsoft 授权，请重试。")));
      server.listen(0, "127.0.0.1", () => {
        const host = "localhost:" + server.address().port;
        const redirect = "http://" + host + "/";
        let consumed = false;
        server.on("request", (req, res) => {
          res.setHeader("Connection", "close");
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Referrer-Policy", "no-referrer");
          res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          if (consumed || req.method !== "GET" || req.headers.host !== host || !req.url.startsWith("/?")) {
            res.writeHead(404).end();
            return;
          }
          const params = new URLSearchParams(req.url.slice(2));
          const code = params.get("code");
          const error = params.get("error");
          if (params.getAll("state").length !== 1 || params.get("state") !== state ||
              !(code || error) || params.getAll("code").length + params.getAll("error").length !== 1) {
            res.writeHead(400).end();
            return;
          }
          consumed = true;
          // Never include OAuth parameters or upstream error text in the page.
          res.end("请返回 PolyFlow 查看 Outlook 连接结果。\nReturn to PolyFlow to check your Outlook connection.", () => {
            if (error) reject(new ApiError(400, "GRAPH_AUTH_CANCELED", "未完成 Microsoft 授权。若学校要求管理员批准，请联系学校 IT。"));
            else resolve({ code, redirect });
          });
        });
        Promise.resolve().then(() => open(redirect)).catch(() => reject(new ApiError(503,
          "GRAPH_BROWSER_UNAVAILABLE", "无法打开浏览器，请检查系统默认浏览器后重试。")));
      });
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    server.close();
    server.closeAllConnections();
  }
}
