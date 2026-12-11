/**
 * Standards-compliant JSON-RPC 2.0 MCP Stdio framing loop.
 * Supports both newline-delimited JSON (MCP spec 2025+) and Content-Length framing.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);

export function negotiateProtocolVersion(requested) {
  if (typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.has(requested)) {
    return requested;
  }
  return "2025-06-18";
}

export function startStdioTransport(handleMessage, opts = {}) {
  const stdin = opts.stdin || process.stdin;
  const stdout = opts.stdout || process.stdout;
  const onClose = opts.onClose || (() => process.exit(0));

  let framingMode = "line";
  let rawBuffer = Buffer.alloc(0);

  function writeResponse(payload, mode) {
    const body = JSON.stringify(payload);
    if (mode === "lsp") {
      stdout.write(
        `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`
      );
    } else {
      stdout.write(`${body}\n`);
    }
  }

  function dispatch(parsed, mode) {
    if (Array.isArray(parsed)) {
      Promise.all(parsed.map((item) => handleMessage(item)))
        .then((results) => {
          const out = results.filter(Boolean);
          if (out.length > 0) writeResponse(out, mode);
        })
        .catch(() => {});
      return;
    }
    Promise.resolve(handleMessage(parsed))
      .then((res) => {
        if (res) writeResponse(res, mode);
      })
      .catch((err) => {
        if (parsed && parsed.id !== undefined) {
          writeResponse(
            {
              jsonrpc: "2.0",
              id: parsed.id,
              error: {
                code: -32603,
                message: err instanceof Error ? err.message : String(err),
              },
            },
            mode
          );
        }
      });
  }

  function drain() {
    while (rawBuffer.length > 0) {
      const head = rawBuffer
        .subarray(0, Math.min(rawBuffer.length, 64))
        .toString("utf8");
      if (/^Content-Length:/i.test(head.trimStart())) {
        framingMode = "lsp";
        const crlf = rawBuffer.indexOf("\r\n\r\n");
        const lf = crlf < 0 ? rawBuffer.indexOf("\n\n") : -1;
        const headerEnd = crlf >= 0 ? crlf : lf;
        const sepLen = crlf >= 0 ? 4 : 2;
        if (headerEnd < 0) return;
        const header = rawBuffer.subarray(0, headerEnd).toString("utf8");
        const m = header.match(/Content-Length:\s*(\d+)/i);
        if (!m) {
          rawBuffer = rawBuffer.subarray(headerEnd + sepLen);
          continue;
        }
        const contentLen = Number(m[1]);
        const total = headerEnd + sepLen + contentLen;
        if (rawBuffer.length < total) return;
        const text = rawBuffer
          .subarray(headerEnd + sepLen, total)
          .toString("utf8");
        rawBuffer = rawBuffer.subarray(total);
        try {
          dispatch(JSON.parse(text), "lsp");
        } catch {
          /* ignore malformed frame */
        }
        continue;
      }

      const nl = rawBuffer.indexOf(0x0a);
      if (nl < 0) return;
      const line = rawBuffer.subarray(0, nl).toString("utf8").trim();
      rawBuffer = rawBuffer.subarray(nl + 1);
      if (!line) continue;
      try {
        dispatch(JSON.parse(line), framingMode);
      } catch {
        /* ignore malformed line */
      }
    }
  }

  stdin.on("data", (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    rawBuffer = rawBuffer.length === 0 ? buf : Buffer.concat([rawBuffer, buf]);
    drain();
  });
  stdin.on("end", onClose);
  stdin.on("close", onClose);
  stdin.resume();
}
