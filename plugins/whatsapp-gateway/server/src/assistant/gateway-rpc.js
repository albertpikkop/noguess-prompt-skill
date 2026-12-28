// How the assistant talks to the gateway's local service. It never starts the service: the
// gateway's own starters do (login start, the agent's WhatsApp tools, wa-gateway). During an
// update the service is down for a moment; a second starter here would make two services.
// While the service is away the assistant only waits, and answers once it is back.
export function gatewayRpc(runtime, { timeoutMs = 120000 } = {}) {
  return (method, params = {}) => runtime.rpc(method, params, { timeoutMs, start: false, log: () => {} })
}
