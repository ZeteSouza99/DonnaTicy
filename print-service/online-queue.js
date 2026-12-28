const fs = require('fs')
const { buildOrderTicket } = require('./order-ticket')

const POLL_MS = 15000
const MAX_WAIT_MS = 120000
const REQUEST_TIMEOUT_MS = 20000

/** Busca no site os pedidos novos e imprime sem depender de navegador aberto. */
class OnlineQueue {
  constructor({ file, print, fetchImpl = fetch, log = console }) {
    Object.assign(this, { file, print, fetch: fetchImpl, log })
    this.state = { connected: false, lastCheckAt: null, lastPrintAt: null, error: null }
    this.connection = null
    this.wait = POLL_MS
    // Ficha que saiu no papel mas cuja confirmação não chegou ao site: não imprime de novo.
    this.unconfirmed = new Set()
    try { this.connection = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* ainda não conectado */ }
  }

  connect(url, token) {
    this.connection = { url, token }
    fs.writeFileSync(this.file, JSON.stringify(this.connection), { mode: 0o600 })
    this.wait = POLL_MS
    this.schedule(0)
  }

  status() {
    return { ...this.state, configured: this.connection !== null }
  }

  async call(route, body) {
    const response = await this.fetch(`${this.connection.url}/api/print-agent/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.connection.token}` },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (response.status === 401) throw new Error('Conexão recusada pelo site. Conecte a impressora novamente em Loja online.')
    if (!response.ok) throw new Error(`O site respondeu com erro ${response.status}`)
    return response.status === 204 ? null : response.json()
  }

  /** Uma consulta; devolve true quando imprimiu e pode haver outra ficha esperando. */
  async check() {
    const { job } = await this.call('next')
    Object.assign(this.state, { connected: true, lastCheckAt: new Date().toISOString(), error: null })
    if (!job) return false
    if (!this.unconfirmed.has(job.id)) {
      try {
        await this.print(buildOrderTicket(job.ticket))
      } catch (error) {
        await this.call(encodeURIComponent(job.id), { ok: false, error: error.message })
        throw new Error(`Impressora: ${error.message}`)
      }
      this.unconfirmed.add(job.id)
      this.state.lastPrintAt = new Date().toISOString()
    }
    await this.call(encodeURIComponent(job.id), { ok: true })
    this.unconfirmed.delete(job.id)
    return true
  }

  async tick() {
    let next = POLL_MS
    try {
      if (await this.check()) next = 0
      this.wait = POLL_MS
    } catch (error) {
      Object.assign(this.state, { error: error.message, connected: !/recusada|site|fetch|aborted|timeout/i.test(error.message) })
      this.log.error(`Pedidos do site: ${error.message}`)
      this.wait = Math.min(this.wait * 2, MAX_WAIT_MS)
      next = this.wait
    }
    this.schedule(next)
  }

  schedule(delay) {
    clearTimeout(this.timer)
    if (this.stopped || !this.connection) return
    this.timer = setTimeout(() => {
      if (this.running) return
      this.running = true
      void this.tick().finally(() => { this.running = false })
    }, delay)
    this.timer.unref?.()
  }

  start() { this.schedule(1000) }
  stop() { this.stopped = true; clearTimeout(this.timer) }
}

module.exports = { OnlineQueue, POLL_MS }
